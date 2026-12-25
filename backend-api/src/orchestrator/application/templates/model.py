"""The parsed Template tree, and the vocabulary a validation reports in.

Every node carries the `line` it began on, so a caller can point at the file rather than
describe it. The tree is frozen: a `ParsedTemplate` is what the YAML said, and changing it
would mean the Run and the file disagreed.

`ValidationError` is a **value**, not an exception. `validate()` never raises on bad input —
malformed YAML is a record with `reason = "invalid yaml"` like any other problem — and
`domain/errors.py` stays the only exception vocabulary this system has.

The reason strings are fixed here, in one place, because they are the contract: FR-5 names
thirteen, the story brief adds five, and the nine below them cover rules those eighteen
cannot name. A rule that needs a new reason adds it here first. The 28th, `invalid value`,
was added after the fact to stop `missing key` from describing a value that is present but
malformed — inside `expect`, inside `retry`, or an enum's `values` entries — instead of a
key that is genuinely absent.
"""

from __future__ import annotations

from collections.abc import Iterable, Iterator
from typing import Any, Literal, get_args

from pydantic import BaseModel, ConfigDict

from orchestrator.application.steps import Gate, KindMeta
from orchestrator.application.templates.conversation_model import ConversationExtras
from orchestrator.application.templates.step_metric_model import StepMetric

#: The declared type of a Template input (brief, key table "input").
InputType = Literal["project", "repository", "string", "path", "enum", "number", "item"]

#: What a step does when it fails, in its plain form. The `{redispatch, max}` form is two
#: fields on `Step`, because a two-key mapping is not a third action.
OnFailAction = Literal["escalate", "fail", "continue"]
TemplateType = Literal["interactive", "auto"]

#: What a Template may write as a scalar: an input default, or one call binding.
Scalar = str | int | float | bool

#: The input types, derived from the alias so the table and the checker cannot disagree.
INPUT_TYPES: frozenset[str] = frozenset(get_args(InputType))

#: The plain `on_fail` actions, derived the same way.
ON_FAIL_ACTIONS: frozenset[str] = frozenset(get_args(OnFailAction))

#: The story statuses an `expect.status_in` list and an `escalate_when` may name (FR-16).
STATUS_TOKENS: frozenset[str] = frozenset(
    {"draft", "ready-for-dev", "in-progress", "in-review", "blocked", "done"}
)

# --- the reason strings (FR-5, plus what the key table needs to say) --------------------

#: FR-5's thirteen.
UNKNOWN_KEY = "unknown key"
UNBOUND_VARIABLE = "unbound variable"
UNKNOWN_KIND = "unknown kind"
USES_AND_RUN = "uses and run on the same step"
#: A loop three deep (a loop may hold one loop; AD-15 amendment, 2026-11-06).
NESTED_FOR_EACH = "nested for_each"
#: A second loop in one `steps` list.
SECOND_FOR_EACH = "second for_each"
EXPRESSION_SYNTAX = "expression syntax"
NON_LITERAL_VERSION = "non-literal version"
CALL_CYCLE = "call cycle"
CALL_DEPTH = "call depth over 3"
CALLEE_INPUT_MISMATCH = "callee input mismatch"
PARALLEL_RESERVED = "parallel is reserved"
CALL_TIMING = "timeout_min or on_fail on a template call"

#: The five the brief adds.
UNKNOWN_FIELD = "unknown field"
DUPLICATE_STEP_ID = "duplicate step id"
BAD_REDISPATCH = "redispatch target not an earlier agent step"
INVALID_ON_FAIL = "invalid on_fail"
INVALID_GATE = "invalid gate"


def unknown_role(value: object) -> str:
    return f"unknown role {value}"


#: The nine the key table states rules for but has no phrase for.
INVALID_YAML = "invalid yaml"
CALLEE_NOT_FOUND = "callee not found"
MISSING_KEY = "missing key"
INVALID_SLUG = "invalid slug"
INVALID_INPUT_TYPE = "invalid input type"
BAD_DEFAULT = "default does not match type"
EMPTY_STEPS = "empty steps"
INVALID_TIMEOUT = "invalid timeout_min"
INVALID_STATUS_TOKEN = "invalid status_in token"

#: The 28th: a value that is present but the wrong shape, where `missing key` would
#: misdescribe a key that is there. Only three contexts get no deeper type check than this
#: (an `expect` scalar, a `retry` scalar, an enum's `values` entries); everywhere else a
#: malformed value already has its own reason.
INVALID_VALUE = "invalid value"

#: A retry block must carry a non-empty `prompt` — absent or empty is not a recoverable
#: default (story 3-5).
RETRY_PROMPT_REQUIRED = "retry prompt required"

#: An agent step `with` block that carries more than one dispatch key (`skill`, `prompt`,
#: `prompt_file`) cannot have a deterministic base sentence — the first one would win, but
#: the author almost certainly intended only one.
INVALID_DISPATCH_FORM = "invalid dispatch form"

#: A `git.submodule` step whose `with` block is neither of the kind's two forms. The spine's
#: DSL row states both cases in as many words: "keys of both forms together, or `workdir`
#: without `branch`, is a validation error" (hub-Run initiative H1, 2026-09-23). Which keys
#: are present is a structural fact a validator can settle; the *values* stay free-form, so
#: `steps/git_submodule.py` re-asks the same question of the resolved row.
INVALID_SUBMODULE_FORM = "invalid git.submodule form"

#: A step whose `id` is a string of digits only (`"1"`, `"42"`) breaks the dot-index
#: bijection AD-15 relies on: the graph would accept it but plan indices would collide.
ALL_DIGIT_STEP_ID = "all-digit step id"

#: A status token named in more than one of `expect.success` / `expect.blocked` /
#: `expect.checkpoint` routes two ways at once, which is no route at all (Operator
#: decision, 2026-09-27: routing is the row's own declaration).
CONFLICTING_ROUTE = "status routed twice"

#: The prose a dispatch owes must be declared (Operator decision, 2026-09-27: the
#: orchestrator sends no words a template did not write). A skill dispatch with no
#: `prompts.dispatch` would send a near-empty prompt; one with no `prompts.rendered` would
#: leave a rendered workflow the agent is never pointed at (the improvisation the clause
#: exists to end); a `pause_when` with no `prompts.halt` is a checkpoint the agent is never
#: asked to stop for.
DISPATCH_PROMPT_REQUIRED = "dispatch prompt required"
RENDERED_PROMPT_REQUIRED = "rendered prompt required"
HALT_PROMPT_REQUIRED = "halt prompt required"

#: A `consult.on` that is not a non-empty list of the stops a consult may take (AD-22): never
#: `budget`, `checkpoint`, `misconfigured`, `plan_stale` or `dependency`.
INVALID_CONSULT_ON = "invalid consult on"

#: A loop's `as` or `bind` name that an enclosing loop, its own `as`, an input, or an earlier
#: key of the same `bind` already holds (AD-15 amendment, 2026-11-06).
LOOP_NAME_BOUND = "loop name already bound"

#: What `judge_text` reports for a text whose validation raised something that is not a port
#: error: a file fault becomes a refusal, never a crash (AD-26).
INVALID_TEMPLATE = "invalid template"

#: Every reason `validate()` can report, in the order above; `findings.py` codes each.
FINDING_REASONS: tuple[str, ...] = (
    UNKNOWN_KEY,
    UNBOUND_VARIABLE,
    UNKNOWN_KIND,
    USES_AND_RUN,
    NESTED_FOR_EACH,
    SECOND_FOR_EACH,
    EXPRESSION_SYNTAX,
    NON_LITERAL_VERSION,
    CALL_CYCLE,
    CALL_DEPTH,
    CALLEE_INPUT_MISMATCH,
    PARALLEL_RESERVED,
    CALL_TIMING,
    UNKNOWN_FIELD,
    DUPLICATE_STEP_ID,
    BAD_REDISPATCH,
    INVALID_ON_FAIL,
    INVALID_GATE,
    INVALID_YAML,
    CALLEE_NOT_FOUND,
    MISSING_KEY,
    INVALID_SLUG,
    INVALID_INPUT_TYPE,
    BAD_DEFAULT,
    EMPTY_STEPS,
    INVALID_TIMEOUT,
    INVALID_STATUS_TOKEN,
    INVALID_VALUE,
    RETRY_PROMPT_REQUIRED,
    INVALID_DISPATCH_FORM,
    INVALID_SUBMODULE_FORM,
    ALL_DIGIT_STEP_ID,
    CONFLICTING_ROUTE,
    DISPATCH_PROMPT_REQUIRED,
    RENDERED_PROMPT_REQUIRED,
    HALT_PROMPT_REQUIRED,
    INVALID_CONSULT_ON,
    LOOP_NAME_BOUND,
    INVALID_TEMPLATE,
)

# --- the tree ---------------------------------------------------------------------------


class InputDecl(BaseModel):
    """One entry of the template's `inputs:` map."""

    model_config = ConfigDict(frozen=True)

    line: int
    name: str
    type: InputType
    required: bool = False
    default: Scalar | None = None
    values: tuple[str, ...] = ()
    description: str | None = None


class ConsultDecl(BaseModel):
    """An `agent` row's `consult` block, as the file wrote it (AD-22). `harness` is `None`
    when the senior runs on the row's own harness."""

    model_config = ConfigDict(frozen=True)

    line: int
    model: str
    harness: str | None = None
    skill: str
    on: tuple[str, ...]
    timeout_min: int | str | None = None
    prompt_dispatch: str
    prompt_answer: str


class AgentExtras(BaseModel):
    """The step-level siblings of `with` that only a `uses: agent` step may carry.

    Flat rather than nested: `expect` and `retry` are two keys with fixed sub-keys, and a
    model per sub-map would be two more shapes for the same information.
    """

    model_config = ConfigDict(frozen=True)

    line: int
    expect_files: tuple[str, ...] = ()
    expect_status_in: tuple[str, ...] = ()
    #: The declared result contract (Operator decision, 2026-09-27): which written status
    #: tokens mean success / an operator question / a spec checkpoint, and which blocking
    #: conditions are a broken installation rather than a question. Free-form tokens — a
    #: non-BMAD method declares its own vocabulary; `STATUS_TOKENS` binds only the legacy
    #: `status_in` and `escalate_when`.
    expect_success: tuple[str, ...] = ()
    expect_blocked: tuple[str, ...] = ()
    expect_checkpoint: tuple[str, ...] = ()
    expect_misconfigured_when: tuple[str, ...] = ()
    retry_max: int | None = None
    retry_prompt: str | None = None
    retry_resume_session: bool = True
    escalate_when: str | None = None
    pause_when: str | None = None
    writes: tuple[str, ...] = ()
    #: The `prompts` clauses — the prose the dispatch is composed from (Operator decision,
    #: 2026-09-27: agent-bound prose lives in the Template, never in orchestrator code).
    #: `redispatch` is the fifth (FR-10, story "a redispatch prompt clause"): what a fresh
    #: dispatch is told when a `verify` row has just sent the Story back.
    prompt_dispatch: str | None = None
    prompt_rendered: str | None = None
    prompt_answer: str | None = None
    prompt_halt: str | None = None
    prompt_redispatch: str | None = None
    #: The sixth (issue #99): what fronts the Run's standing rules on every dispatch.
    prompt_standing: str | None = None
    consult: ConsultDecl | None = None


class TemplateCall(BaseModel):
    """A `uses: template` step's `with`: which callee, bound to what.

    `version` is `None` for an unpinned call — the file named the callee and no version, so
    it resolves to the callee's latest stored version at validate and plan time.
    """

    model_config = ConfigDict(frozen=True)

    line: int
    name: str
    version: int | None
    inputs: tuple[tuple[str, Scalar], ...] = ()


class Step(BaseModel):
    """One step of a Template, with its kind's metadata resolved (AD-9)."""

    model_config = ConfigDict(frozen=True)

    line: int
    id: str
    uses: str
    meta: KindMeta
    role: str | None = None
    #: The `with` map as pairs, in file order; empty for a `uses: template` step, whose
    #: `with` is the `call` below.
    params: tuple[tuple[str, Any], ...] = ()
    #: What the file declared. `None` means the step is in `unvalidated` (NFR-2); it is
    #: never filled in from `meta.gate_default`.
    gate: Gate | None = None
    #: A positive integer, or one `{{ }}` resolved when the row is planned.
    timeout_min: int | str | None = None
    stall_min: int | str | None = None
    on_fail: OnFailAction | None = None
    redispatch: str | None = None
    redispatch_max: int | None = None
    #: The senior a `run` row's redispatch consults once its bound is used up (story 1-6).
    redispatch_consult: ConsultDecl | None = None
    agent: AgentExtras | None = None
    call: TemplateCall | None = None
    conversation: ConversationExtras | None = None
    #: A `git.push` row's declared `retry {max, sync_first}`, as plain values.
    push_retry: dict[str, Any] | None = None


class ForEach(BaseModel):
    """The loop construct: it may hold one loop among its `steps`. Not a step: a path segment.

    `bind` is the names the loop adds per item, each value text interpolated against the
    scope the loop's steps see minus the `bind` names themselves.
    """

    model_config = ConfigDict(frozen=True)

    line: int
    id: str
    source: str
    as_name: str
    steps: tuple[Step | ForEach, ...] = ()
    bind: tuple[tuple[str, str], ...] = ()
    pause_before_item_when: str | None = None
    pause_after_item_when: str | None = None
    only: str | None = None


class ParsedTemplate(BaseModel):
    """A Template file that said exactly what it meant."""

    model_config = ConfigDict(frozen=True)

    line: int
    name: str
    version: int
    description: str | None = None
    inputs: tuple[InputDecl, ...] = ()
    steps: tuple[Step | ForEach, ...] = ()
    metrics: tuple[StepMetric, ...] = ()
    type: TemplateType = "auto"


# --- the result --------------------------------------------------------------------------


class ValidationError(BaseModel):
    """One problem, named by line and reason. A value; never raised."""

    model_config = ConfigDict(frozen=True)

    template: str | None = None
    version: int | None = None
    line: int
    reason: str


class ValidationResult(BaseModel):
    """What `validate()` returns: the tree, every problem, and every unchecked step.

    `template` is `None` whenever `errors` is non-empty — there is no half-parsed tree.
    `unvalidated` holds the path of every executable step that declared no `gate`; those
    are not errors (NFR-2), and they are reported whether or not errors exist.
    """

    model_config = ConfigDict(frozen=True)

    template: ParsedTemplate | None = None
    errors: tuple[ValidationError, ...] = ()
    unvalidated: tuple[str, ...] = ()


def all_steps(entries: Iterable[Step | ForEach]) -> Iterator[Step]:
    """Every `Step` under these entries at every loop depth, in file order."""
    for entry in entries:
        if isinstance(entry, ForEach):
            yield from all_steps(entry.steps)
        else:
            yield entry


def all_loops(entries: Iterable[Step | ForEach]) -> Iterator[ForEach]:
    """Every loop under these entries at every depth, outer first."""
    for entry in entries:
        if isinstance(entry, ForEach):
            yield entry
            yield from all_loops(entry.steps)
