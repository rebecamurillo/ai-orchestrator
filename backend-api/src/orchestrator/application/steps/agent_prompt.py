"""Pure prompt builder for the `agent` kind (AD-9, FR-14).

**Every sentence comes from the Template** (Operator decision, 2026-09-27): the row's
`prompts` clauses — `dispatch`, `rendered`, `answer`, `halt`, `redispatch`, `standing` — are the
Template's own prose, `{{ }}`-resolved by the planner, and this module only selects the
clauses the dispatch owes, fills their runtime placeholders, and joins the present parts
with single spaces. It writes no words of its own: a template that declares no clause sends
none, and an undeclared `answer` clause degrades to the Operator's raw answer text — their
words, not this module's. A separator is not prose: the one thing composed in code is the
`" "` between parts (and the retry join in `steps/agent.py::_planned`), which carries no
words.

**The fifth clause, `redispatch`, is a fresh dispatch's own** (FR-10, story "a redispatch
prompt clause"): what `steps/agent.py::_planned` prepends when a `verify` row has just sent
the Story back, filled with the `command`, `code` and `tail` `context.VerifyFailure` carries
— `redispatch_clause` below is the pure function that fills it; nothing prepends it here,
the same way the retry join lives in `agent.py` and not in this module.

**Two substitution passes, by design.** `{{ }}` is the planner's (AD-7) and is gone before
a row ever reaches here. The single-brace tokens below are runtime facts the planner cannot
know — the rendered snapshot path, the Operator's answer, the `workdir`-absolutised spec
folder `agent_workdir.prompt_scope` rewrites — and they are filled in one `re.sub` pass
whose replacement values are inserted literally and never re-scanned, so braces inside
operator-authored intent or answer text are inert. A token the table below does not name
(`{storyid}`) stays literal prose.

No I/O imports — the caller reads any `prompt_file` and passes the content in.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from typing import Any

from orchestrator.application.steps import agent_answer
from orchestrator.application.steps.agent_answer import (
    ANSWER_EVENT,
    ANSWER_KEY,
    CONDITION_KEY,
    SENIOR_ANSWER_EVENT,
)
from orchestrator.application.steps.context import resolved_text
from orchestrator.application.steps.verify_failure import VerifyFailure
from orchestrator.application.story_file import NO_EXIT_CODE
from orchestrator.application.templates.agent_row import (
    PROMPT_EXTRA_KEY,
    PROMPTS_KEY,
    SPEC_FOLDER_KEY,
    STORY_ID_KEY,
)
from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.entities.gate_record import GateRecord

#: The `with` key that carries a literal prompt string.
PROMPT_KEY = "prompt"
#: The `with` key that names a file whose content is used as the prompt base.
PROMPT_FILE_KEY = "prompt_file"
#: The `with` key that carries a pasted intent — filled into the dispatch clause's
#: `{intent}` token (the intent-dispatch form).
INTENT_KEY = "intent"
#: The `with` key for the skill dispatch form (kept here alongside its siblings).
SKILL_KEY = "skill"

#: The clause names, as `templates/table.py::PROMPTS_KEYS` spells them.
DISPATCH_CLAUSE = "dispatch"
RENDERED_CLAUSE = "rendered"
ANSWER_CLAUSE = "answer"
HALT_CLAUSE = "halt"
REDISPATCH_CLAUSE = "redispatch"
STANDING_CLAUSE = "standing"

#: Every runtime token a clause may name. One pattern rather than one per clause: which
#: tokens actually fill is decided by the values each call passes, and an unfilled one
#: stays literal — never an error inside a durable step. `command`, `code` and `tail` are
#: `redispatch_clause`'s own; no other clause's call site passes them, so a `{tail}` written
#: into `dispatch` or any other clause is left exactly where `_fill` finds it. `rules` is
#: the `standing` clause's own, filled the same way.
PLACEHOLDER = re.compile(
    r"\{(skill|spec_folder|story_id|intent|path|condition|answer|command|code|tail|rules)\}"
)
#: The `standing` clause's token, where the list of rules goes.
RULES_TOKEN = "{rules}"


def compose_prompt(  # noqa: PLR0913 — FR-14's three, and three runtime facts beside the row
    with_resolved: Mapping[str, Any],
    resume_signal: GateRecord | None,
    previous_attempt: Attempt | None,
    *,
    prompt_file_content: str | None = None,
    workflow_path: str | None = None,
    standing: Sequence[str] = (),
) -> str:
    """What the harness is asked: the row's own clauses, filled and joined (FR-14, AD-7).

    Base selection (exactly one of these fires):
    - `prompt` key present → its value, verbatim — the Template's own instructions.
    - `prompt_file_content` provided → the pre-read file content, verbatim.
    - otherwise → the row's `dispatch` clause, with `{skill}`, `{spec_folder}`,
      `{story_id}` and `{intent}` filled from the row.

    `workflow_path` is the snapshot `agent_render` rendered for this row, when it rendered
    one; it fills the `rendered` clause, which prefixes the dispatch form and only that —
    `prompt` and `prompt_file` carry their own instructions and never render. The
    `prompt_extra`, `answer` and `halt` parts are appended the same way for all forms;
    `agent_answer.halts_after_planning` is the one place that decides the halt.

    `standing` is the Run's standing rules' words, oldest first (issue #99): after
    `prompt_extra`, every form carries them through the row's `standing` clause, or bare when
    the row declares none — the Operator's own words, the way an undeclared `answer` is.

    Total over any row: a stored version with no clauses composes from empty parts rather
    than raising — validation is the guard, not this function.

    `previous_attempt` stays in the signature deliberately: it is the seam FR-14 reserves
    for a dispatch that must read the attempt before it, and every caller already holds it.
    """
    del previous_attempt  # reserved by FR-14's signature; nothing composed from it today
    clauses = _clauses(with_resolved)
    skill = resolved_text(with_resolved, SKILL_KEY)
    own_text = PROMPT_KEY in with_resolved or prompt_file_content is not None
    parts: list[str] = []
    if workflow_path is not None and not own_text:
        rendered = str(clauses.get(RENDERED_CLAUSE, ""))
        parts.append(_fill(rendered, {"skill": skill, "path": workflow_path}))
    parts.append(_base(with_resolved, clauses, skill, prompt_file_content))
    parts.append(resolved_text(with_resolved, PROMPT_EXTRA_KEY))
    parts.append(_standing(clauses, standing))
    if resume_signal is not None and resume_signal.event == ANSWER_EVENT:
        parts.append(_answer(clauses, resume_signal))
    if resume_signal is not None and resume_signal.event == SENIOR_ANSWER_EVENT:
        # already the consult's own `answer` clause, filled when it was recorded (AD-22)
        parts.append(str(resume_signal.payload.get(agent_answer.TEXT_KEY, "")))
    if agent_answer.halts_after_planning(with_resolved, resume_signal):
        parts.append(str(clauses.get(HALT_CLAUSE, "")))
    return " ".join(part for part in parts if part)


def answer_clause(with_resolved: Mapping[str, Any], resume_signal: GateRecord) -> str:
    """The Answer part alone — what a resumed session is sent as its next turn.

    The same clause `compose_prompt` appends, so session mode (AD-13) and a fresh dispatch
    quote one sentence; a row that declares no `answer` clause sends the Operator's own
    words and nothing else.
    """
    return _answer(_clauses(with_resolved), resume_signal)


def redispatch_clause(with_resolved: Mapping[str, Any], failure: VerifyFailure) -> str:
    """What a fresh dispatch is told when a `verify` row has just sent the Story back
    (FR-10): the row's own `redispatch` clause, with `{command}`, `{code}` and `{tail}`
    filled from `failure` — `steps/agent.py::_planned` is the one caller, and only for a
    fresh dispatch that followed a redispatch. An undeclared clause is `""`, the same as
    every other clause a row does not carry.

    A senior's `diagnosis` of the same failure (AD-22, story 1-6) follows the clause as it
    came, unfilled: it is the senior's prose, not the Template's, so no token in it is read.
    A row with no clause is still told it."""
    declared = _clauses(with_resolved).get(REDISPATCH_CLAUSE)
    parts = [failure.diagnosis]
    if declared is not None:
        stated = NO_EXIT_CODE if failure.exit_code is None else str(failure.exit_code)
        filled = {"command": failure.command, "code": stated, "tail": "\n".join(failure.log_tail)}
        parts.insert(0, _fill(str(declared), filled))
    return " ".join(part for part in parts if part)


def _clauses(with_resolved: Mapping[str, Any]) -> Mapping[str, Any]:
    declared = with_resolved.get(PROMPTS_KEY)
    return declared if isinstance(declared, Mapping) else {}


def _base(
    with_resolved: Mapping[str, Any],
    clauses: Mapping[str, Any],
    skill: str,
    prompt_file_content: str | None,
) -> str:
    if PROMPT_KEY in with_resolved:
        return str(with_resolved[PROMPT_KEY])
    if prompt_file_content is not None:
        return prompt_file_content
    return _fill(
        str(clauses.get(DISPATCH_CLAUSE, "")),
        {
            "skill": skill,
            "spec_folder": resolved_text(with_resolved, SPEC_FOLDER_KEY),
            "story_id": resolved_text(with_resolved, STORY_ID_KEY),
            "intent": resolved_text(with_resolved, INTENT_KEY),
        },
    )


def _answer(clauses: Mapping[str, Any], resume_signal: GateRecord) -> str:
    payload = resume_signal.payload
    answer = str(payload.get(ANSWER_KEY, ""))
    declared = clauses.get(ANSWER_CLAUSE)
    if declared is None:
        return answer
    condition = str(payload.get(CONDITION_KEY, ""))
    return _fill(str(declared), {"condition": condition, "answer": answer})


def _standing(clauses: Mapping[str, Any], rules: Sequence[str]) -> str:
    """The rules, one `- ` line each, in the `standing` clause's `{rules}`. A clause that
    names no `{rules}` is followed by them: the Operator's words are never dropped."""
    if not rules:
        return ""
    listed = "\n".join(f"- {rule}" for rule in rules)
    declared = clauses.get(STANDING_CLAUSE)
    if declared is None:
        return listed
    if RULES_TOKEN not in str(declared):
        return f"{declared}\n{listed}"
    return _fill(str(declared), {"rules": listed})


def _fill(clause: str, values: Mapping[str, str]) -> str:
    """One literal-insertion pass: a value is never re-scanned for tokens of its own."""
    return PLACEHOLDER.sub(lambda match: values.get(match.group(1), match.group(0)), clause)
