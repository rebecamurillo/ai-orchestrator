"""`validate()` — the one function that reads Template DSL v1 (AD-15).

`POST /templates/{name}/validate`, `plan_run` and `application/graph.py` call this and
nothing else parses Template YAML. There is no second parser, in Python or in TypeScript:
what the editor shows and what a Run is planned from are the same judgement.

Four things hold whatever the input is:

- **It never raises.** Text that is not YAML at all is one `invalid yaml` record.
- **Every problem in the file is found in one pass.** The three checkers each read the
  whole tree and each skips what it cannot read, so a file with several mistakes reports
  several mistakes rather than the first one.
- **Errors come back sorted by line.** The sort is stable, so within one line the order is
  the order the checkers found them in — the same output for the same input, every time.
- **`template` is `None` whenever `errors` is non-empty.** There is no partially valid
  Template; `unvalidated` is reported either way, because a step with no declared gate is
  a fact about the file and not a consequence of the rest of it (NFR-2).
"""

from __future__ import annotations

from typing import Any

from orchestrator.application.steps import (
    AGENT_KIND,
    CONVERSATION_KIND,
    KIND_META,
    PUSH_KIND,
    PUSH_RETRY_KEY,
    TEMPLATE_CALL_KIND,
)
from orchestrator.application.templates.calls import check_calls
from orchestrator.application.templates.consult import parse_consult
from orchestrator.application.templates.conversation import (
    check_conversations,
    parse_conversation,
)
from orchestrator.application.templates.expressions import check_expressions
from orchestrator.application.templates.keys import check_keys
from orchestrator.application.templates.lines import (
    AS_KEY,
    BIND_KEY,
    FOR_EACH_KEY,
    LinedMap,
    LinedSeq,
    as_map,
    as_seq,
    child_steps,
    is_for_each,
    key_line,
    load_with_lines,
)
from orchestrator.application.templates.model import (
    INVALID_VALUE,
    INVALID_YAML,
    AgentExtras,
    ForEach,
    InputDecl,
    ParsedTemplate,
    Step,
    TemplateCall,
    ValidationError,
    ValidationResult,
)
from orchestrator.application.templates.on_fail import parse_redispatch_consult
from orchestrator.application.templates.step_metrics import parse_metrics
from orchestrator.application.templates.table import (
    DEFAULT_TEMPLATE_TYPE,
    ROLE_KEY,
    RUN_KEY,
    RUN_SUGAR_KIND,
    TEMPLATE_TYPE_KEY,
    WITH_KEY,
    WRITES_KEY,
    is_count,
    problem,
)
from orchestrator.domain.ports.templates import TemplateVersionRepository

#: The byte a PostgreSQL `text` column cannot hold.
NUL = "\x00"

#: The `with` key a bare `run: <command>` desugars into.
COMMAND_KEY = "command"

#: `resume_session` defaults on: a harness that can resume a session should resume it.
RESUME_DEFAULT = True


def validate(
    yaml_text: str, *, templates: TemplateVersionRepository, root_version: int | None = None
) -> ValidationResult:
    """Read one Template file: the parsed tree, or every problem in it, by line and reason.

    `root_version` is the number the text is stored under, for a stored text; `None` reads
    the text as the next version of its name (AD-15 amendment: the `version:` line is not
    the identity).
    """
    loaded = load_with_lines(yaml_text)
    if loaded.root is None:
        return ValidationResult(errors=(problem(loaded.line, INVALID_YAML),))
    root = loaded.root
    unstorable = _deduplicated(_unstorable_text(root))
    if unstorable:
        unstorable.sort(key=lambda record: record.line)
        return ValidationResult(errors=tuple(_stamped(record, root) for record in unstorable))
    found, unvalidated = check_keys(root)
    found += check_conversations(root)
    found += check_expressions(root)
    found += check_calls(root, templates, root_version)
    unique = _deduplicated(found)
    unique.sort(key=lambda record: record.line)
    errors = tuple(_stamped(record, root) for record in unique)
    if errors:
        return ValidationResult(errors=errors, unvalidated=tuple(unvalidated))
    return ValidationResult(template=parse(root), unvalidated=tuple(unvalidated))


def _unstorable_text(root: LinedMap) -> list[ValidationError]:
    """`invalid value` for every string a stored `text` column cannot hold: one with a NUL, or
    one that does not encode as UTF-8 (a lone surrogate). Keys are reported at their own line,
    values at their key's. Iterative, and each shared (aliased) node is visited once."""
    found: list[ValidationError] = []
    seen: set[int] = set()
    pending: list[tuple[object, int]] = [(root, root.line)]
    while pending:
        node, line = pending.pop()
        if isinstance(node, str):
            if not _storable(node):
                found.append(problem(line, INVALID_VALUE))
            continue
        if not isinstance(node, LinedMap | LinedSeq) or id(node) in seen:
            continue
        seen.add(id(node))
        if isinstance(node, LinedSeq):
            pending.extend((item, node.line) for item in node)
            continue
        key_at = {(type(key), key): at for key, at in node.key_order}
        for key, value in node.items():
            at = key_at.get((type(key), key), node.line)
            pending.append((key, at))
            pending.append((value, at))
    return found


def _storable(text: str) -> bool:
    if NUL in text:
        return False
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def _deduplicated(found: list[ValidationError]) -> list[ValidationError]:
    """One record per `(line, reason)`, in the order they were first found.

    Two checkers can reach the same offence by different routes — a callee pinned twice by
    the same caller is one mistake — and the matrix promises one error per row. The cost is
    that two genuinely separate offences sharing a line and a reason are reported once;
    the line is the unit the Operator acts on, so that is the right side to err on.
    """
    seen: set[tuple[int, str]] = set()
    unique: list[ValidationError] = []
    for record in found:
        key = (record.line, record.reason)
        if key in seen:
            continue
        seen.add(key)
        unique.append(record)
    return unique


def _stamped(record: ValidationError, root: LinedMap) -> ValidationError:
    """Each record says which Template it is about, as far as the file managed to say."""
    name, version = root.get("name"), root.get("version")
    return record.model_copy(
        update={
            "template": name if isinstance(name, str) else None,
            "version": version if is_count(version) else None,
        }
    )


# --- building the tree ---------------------------------------------------------------------


def parse(root: LinedMap) -> ParsedTemplate:
    """The frozen tree of a file that has already passed every checker."""
    inputs = as_map(root.get("inputs")) or LinedMap()
    return ParsedTemplate(
        line=root.line,
        name=root["name"],
        version=root["version"],
        description=_text(root.get("description")),
        inputs=tuple(_input(inputs, name) for name in inputs),
        steps=tuple(_entry(node) for node in child_steps(root)),
        metrics=parse_metrics(root),
        type=root.get(TEMPLATE_TYPE_KEY, DEFAULT_TEMPLATE_TYPE),
    )


def _text(value: Any) -> str | None:
    return value if isinstance(value, str) else None


def _plain(value: Any) -> Any:
    """The same value with the line bookkeeping dropped: a tree, not a loader's output."""
    mapping = as_map(value)
    if mapping is not None:
        return {key: _plain(sub) for key, sub in mapping.items()}
    sequence = as_seq(value)
    if sequence is not None:
        return [_plain(item) for item in sequence]
    return value


def _input(inputs: LinedMap, name: str) -> InputDecl:
    decl = inputs[name]
    return InputDecl(
        line=key_line(inputs, name, inputs.line),
        name=name,
        type=decl["type"],
        required=decl.get("required") is True,
        default=decl.get("default"),
        values=tuple(as_seq(decl.get("values")) or ()),
        description=decl.get("description"),
    )


def _entry(node: LinedMap) -> Step | ForEach:
    if is_for_each(node):
        return ForEach(
            line=node.line,
            id=node["id"],
            source=node[FOR_EACH_KEY],
            as_name=node[AS_KEY],
            steps=tuple(_entry(child) for child in child_steps(node)),
            bind=_bind(node),
            pause_before_item_when=_text(node.get("pause_before_item_when")),
            pause_after_item_when=_text(node.get("pause_after_item_when")),
            only=_text(node.get("only")),
        )
    return _step(node)


def _bind(node: LinedMap) -> tuple[tuple[str, str], ...]:
    bound = as_map(node.get(BIND_KEY)) or LinedMap()
    return tuple((str(key), str(value)) for key, value in bound.items())


def _step(node: LinedMap) -> Step:
    kind = RUN_SUGAR_KIND if RUN_KEY in node else str(node["uses"])
    params = as_map(node.get(WITH_KEY)) or LinedMap()
    action, redispatch, limit = _on_fail(node)
    return Step(
        line=node.line,
        id=node["id"],
        uses=kind,
        meta=KIND_META[kind],
        role=node.get(ROLE_KEY),
        params=_params(node, params, kind),
        gate=node.get("gate"),
        timeout_min=node.get("timeout_min"),
        stall_min=node.get("stall_min"),
        on_fail=action,
        redispatch=redispatch,
        redispatch_max=limit,
        redispatch_consult=parse_redispatch_consult(node),
        agent=_agent(node) if kind == AGENT_KIND else None,
        call=_call(params) if kind == TEMPLATE_CALL_KIND else None,
        conversation=parse_conversation(node) if kind == CONVERSATION_KIND else None,
        push_retry=_push_retry(node) if kind == PUSH_KIND else None,
    )


def _push_retry(node: LinedMap) -> dict[str, Any] | None:
    declared = as_map(node.get(PUSH_RETRY_KEY))
    return dict(declared) if declared else None


def _params(node: LinedMap, params: LinedMap, kind: str) -> tuple[tuple[str, Any], ...]:
    """The `with` map as pairs. A call's `with` is its `call`, so it holds no params."""
    if RUN_KEY in node:
        return ((COMMAND_KEY, _plain(node[RUN_KEY])),)
    if kind == TEMPLATE_CALL_KIND:
        return ()
    return tuple((str(key), _plain(value)) for key, value in params.items())


def _on_fail(node: LinedMap) -> tuple[Any, str | None, int | None]:
    value = node.get("on_fail")
    if isinstance(value, str):
        return value, None, None
    redispatch = as_map(value)
    if redispatch is None:
        return None, None, None
    return None, redispatch["redispatch"], redispatch["max"]


def _agent(node: LinedMap) -> AgentExtras:
    expect = as_map(node.get("expect")) or LinedMap()
    retry = as_map(node.get("retry")) or LinedMap()
    prompts = as_map(node.get("prompts")) or LinedMap()
    return AgentExtras(
        line=node.line,
        expect_files=tuple(as_seq(expect.get("files")) or ()),
        expect_status_in=tuple(as_seq(expect.get("status_in")) or ()),
        expect_success=tuple(as_seq(expect.get("success")) or ()),
        expect_blocked=tuple(as_seq(expect.get("blocked")) or ()),
        expect_checkpoint=tuple(as_seq(expect.get("checkpoint")) or ()),
        expect_misconfigured_when=tuple(as_seq(expect.get("misconfigured_when")) or ()),
        retry_max=retry.get("max"),
        retry_prompt=retry.get("prompt"),
        retry_resume_session=retry.get("resume_session", RESUME_DEFAULT),
        escalate_when=_text(node.get("escalate_when")),
        pause_when=_text(node.get("pause_when")),
        writes=tuple(as_seq(node.get(WRITES_KEY)) or ()),
        prompt_dispatch=_text(prompts.get("dispatch")),
        prompt_rendered=_text(prompts.get("rendered")),
        prompt_answer=_text(prompts.get("answer")),
        prompt_halt=_text(prompts.get("halt")),
        prompt_redispatch=_text(prompts.get("redispatch")),
        prompt_standing=_text(prompts.get("standing")),
        consult=parse_consult(node),
    )


def _call(params: LinedMap) -> TemplateCall:
    bindings = as_map(params.get("inputs")) or LinedMap()
    return TemplateCall(
        line=params.line,
        name=params["name"],
        version=params.get("version"),
        inputs=tuple((str(key), value) for key, value in bindings.items()),
    )
