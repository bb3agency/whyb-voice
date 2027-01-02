"""How every text-generation task asks its model: temperature, thinking, and the record of
what was asked (D-1074).

`TASKS` is the one place a task's sampling settings live, each with its reason. A call site
names its task (`script_assist.ask_json(task=...)`, `BackgroundLeg.complete(task=...)`) and
never spells a temperature or a thinking level itself, so the settings can be read, reviewed
and changed in one file, and the offline harness (`scripts/eval_ai_tasks.py`) knows every
task by the same name.

TEMPERATURE. Sent only where the model takes it. Every Gemini 3 model keeps its default:
"For all Gemini 3 models, we strongly recommend keeping the temperature parameter at its
default value of 1.0", and lowering it "may lead to unexpected behavior, such as looping or
degraded performance" (ai.google.dev/gemini-api/docs/generate-content/gemini-3 and
.../interactions/gemini-3, read 29 Nov 2026); `engine.keeps_default_temperature` is the trap
that says which models. So on the platform's Gemini leg (`copilot_fast_model`, a Gemini 3
Flash-Lite) the figures below reach only the Sarvam standby, where low
values are the usual choice for extraction and classification and a higher one buys variety
where variety is the point (test callers, an opening line).

THINKING. Gemini 3.1 and 3.5 Flash-Lite think at `minimal` unless told otherwise, Google's
"Near-off thinking, lowest latency", and Google suggests minimal for "fact retrieval or
classification" and `low` for "Cost- and latency-sensitive workloads ... Still capable on
agentic tasks" (aistudio.google.com/docs/thinking, read 29 Nov 2026). So sorting, naming,
classifying and short drafting stay `minimal`, now said rather than inherited, and only the
single-request judgements over many rules think at `low`. Thinking tokens are billed as
output (same page). Whether they also draw on `max_tokens` is not stated by Google; developer
reports say they do (discuss.ai.google.dev "Thinking ate all the tokens and hit MAX_TOKENS",
read 29 Nov 2026, REPORTED), so a task that thinks above `minimal` gets
`THINKING_HEADROOM_TOKENS` on top of its ceiling on the Gemini leg.

The Sarvam standby always asks with thinking off (`STANDBY_THINKING`): left unset, Sarvam
reasons at its default (medium) and bills it as completion tokens inside the standby's lower
ceiling, which emptied a Pip answer on 30 Oct 2026 (`copilot/service.py`) and doubled a call
reading's spend on 24 Oct 2026 (D-879).
"""

from __future__ import annotations

import hashlib
from collections.abc import Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import Final, Literal

from whyb_shared.engine import ThinkingLevel, keeps_default_temperature

from apps.api.core.logging import get_logger
from apps.workers.chat import ReasoningEffort

log = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class TaskSettings:
    temperature: float
    thinking: ReasoningEffort
    reason: str


def _classify(reason: str) -> TaskSettings:
    return TaskSettings(0.0, "minimal", reason)


def _draft(reason: str, temperature: float = 0.2) -> TaskSettings:
    return TaskSettings(temperature, "minimal", reason)


def _judge(reason: str, temperature: float = 0.1) -> TaskSettings:
    return TaskSettings(temperature, "low", reason)


#: Every generation task, by the name its call site passes.
TASKS: Final[Mapping[str, TaskSettings]] = MappingProxyType(
    {
        # --- classify, sort, read: one right answer ------------------------------------
        "business_type": _classify("picks one business type from a closed list"),
        "step_progress": _classify("reads which script steps a call reached"),
        "kb_teach_sort": _draft("sorts what the owner typed into knowledge parts", 0.1),
        "gap_topics": _draft("names the topics callers asked that knowledge lacks", 0.1),
        "caller_help": _draft("answers a caller's question from the business's facts", 0.1),
        "likely_questions": _draft("finds what a script's callers will ask that nobody answered"),
        "teach_questions": _draft("drafts a question the owner can answer", 0.1),
        "again_aim": _draft("one aim for calling a campaign's undecided people again"),
        "campaign_people": _classify("whether a campaign rings the public or other businesses"),
        "asked_details": _classify("which step of a script finds out each detail to note"),
        "answered_lines": _classify("which lines fit only a call the agent places"),
        "script_edit_map": _draft("places the owner's change on the script's steps", 0.1),
        "kb_gloss": _classify("an English gloss of a knowledge chunk, a retrieval key"),
        "copilot_memory": _classify("distils facts the person stated; nothing invented"),
        # --- draft from the business's own data: grounded, low variety -----------------
        "business_outcomes_draft": _draft("the outcomes this business's calls end in"),
        "lead_fields_draft": _draft("the details this business collects from callers"),
        "core_labels": _draft("names the core lead details in the business's words"),
        "field_suggestions": _draft("suggests details its calls show it should collect"),
        "script_plan": _judge(
            "plans the script's steps against every task the owner listed and the "
            "business's facts, one request whose mistakes every step inherits",
            0.2,
        ),
        "step_outcomes": _draft("writes what each step's ending means"),
        "company_training_review": _judge(
            "reviews the training against the business's facts and rules in one pass", 0.2
        ),
        "agent_test_judge": _judge(
            "judges each test conversation against the agent's rules and facts"
        ),
        "agent_test_improve": _judge(
            "turns failed tests into small script edits and facts, each with a reason", 0.3
        ),
        "weekly_summary": _draft("one paragraph from the week's own figures"),
        "repair_judge": _classify("whether a replayed reply makes one named mistake"),
        "repair_rule": _draft("one rule against a mistake the ready rules did not stop", 0.6),
        # --- write in the business's voice: some variety wanted -------------------------
        "first_run_questions": _judge(
            "tells what the business is from what its calls are for, in rambling dictated words, "
            "and asks what those calls still lack; the goal, the notes and the script follow it",
            0.2,
        ),
        "knowledge_digest": _judge(
            "says what a file or website tells a caller, and whether it was written for one", 0.1
        ),
        "company_training_proposal": _draft("proposes training lines from the facts", 0.3),
        "campaign_whatsapp_follow_up": _draft("a follow-up message for one campaign", 0.3),
        "whatsapp_message": _judge(
            "one WhatsApp message written, tidied or put right, sent to customers for months", 0.2
        ),
        "whatsapp_message_check": _judge("finds what a WhatsApp message got wrong", 0.0),
        "whatsapp_messages": _judge(
            "the ready-made WhatsApp messages in a business's words, which nobody reads first", 0.3
        ),
        "profile_wording": _draft("words the business profile for the owner", 0.3),
        "starter_steps": _draft("a first set of script steps for the business", 0.3),
        "draft_judge": _judge(
            "holds a whole draft to its goal, part by part; a missed part is a call that never "
            "asks it, and a false one rewrites a good step",
        ),
        "draft_review": _judge(
            "hears a draft's lines as a person who takes such calls; a wrong one makes an agent "
            "sound like a book, or changes a line that was right",
        ),
        "honest_answers": _judge(
            "what these callers will ask that nobody answered; a wrong one tells a caller the "
            "agent does not know what it does",
        ),
        "owner_facts": _draft("finds the facts an owner typed, copied as they stand", 0.1),
        "step_frame": _draft("the frame around a script's steps", 0.3),
        "step_parts": _draft("fixes lines outside the steps one by one", 0.3),
        "urgent_judgement": _judge(
            "decides from what a business does whether its callers can have something that cannot "
            "wait, and by what signs; a wrong one rings people at night or leaves somebody waiting"
        ),
        "business_copy": _draft("the examples screens show this business", 0.4),
        "spoken_suggest": _draft(
            "other natural ways to say one of our lines; three that differ is the point", 0.7
        ),
        "opening_line": _draft("the agent's opening line in its own words", 0.5),
        "step_words": _draft(
            "one step's spoken lines; variety keeps steps from sounding alike", 0.6
        ),
        "agent_test_scenarios": _draft(
            "test callers for this agent; variety is the point of a test set", 0.9
        ),
        # --- offline evaluation (`scripts/`), never a client's screen -------------------
        "script_eval_judge": _judge("scores a script on the rubric, quotes checked", 0.0),
    }
)

#: Thinking on the Sarvam standby, whatever the task.
STANDBY_THINKING: Final[ReasoningEffort] = "off"

#: Added to a task's `max_tokens` on the Gemini leg when it thinks above `minimal`. The
#: scale is Google's own: `low` is a 1,024-token budget on Gemini 2.5
#: (aistudio.google.com/docs/openai, read 29 Nov 2026).
THINKING_HEADROOM_TOKENS: Final = 1_024


#: Room for thinking above an answer's own ceiling, by level, for a person's question to Pip.
#: `medium` and `high` are the budgets Google maps those levels to on 2.5
#: (aistudio.google.com/docs/openai, read 28 Dec 2026). `low` is given four times its own
#: 1,024, because Gemini 3 publishes no bound for a level, thinking draws on the same ceiling
#: as the words, and a turn that spends all of it on thinking answers nothing. A ceiling is
#: paid for only as far as it is used.
THINKING_ROOM_TOKENS: Final[Mapping[ThinkingLevel, int]] = MappingProxyType(
    {"minimal": 1_024, "low": 4_096, "medium": 8_192, "high": 24_576}
)


def task_settings(task: str) -> TaskSettings:
    """`task`'s settings. An unknown name raises: a task with no stated settings must not
    run on a default nobody chose."""
    try:
        return TASKS[task]
    except KeyError:
        raise KeyError(f"generation task {task!r} is not in workers/generation.TASKS") from None


def sent_temperature(model: str, temperature: float) -> float | None:
    """The temperature to put on a request to `model`, or None to leave the key out."""
    return None if keeps_default_temperature(model) else temperature


def ceiling(settings: TaskSettings, max_tokens: int, *, gemini: bool) -> int:
    """`max_tokens` with room for thinking on a Gemini leg that thinks above minimal."""
    thinks = settings.thinking not in ("off", "minimal")
    return max_tokens + THINKING_HEADROOM_TOKENS if gemini and thinks else max_tokens


def prompt_fingerprint(instruction: str) -> str:
    """A short, stable id of the instruction a task was asked under. Every edit of a prompt
    changes it with nothing to bump by hand, so two outputs can be compared knowing whether
    the same prompt wrote them."""
    return hashlib.sha256(instruction.encode("utf-8")).hexdigest()[:12]


OutputFormat = Literal["json_schema", "json_object", "text"]


@dataclass(frozen=True, slots=True)
class GenerationRecord:
    """What one answer was asked with and which leg wrote it: ids and settings, never text
    (hard rule 6). Travels on the answer to the meter (`usage_events.meta`) and to one log
    line, so a stored output can be traced to its task, prompt, leg and repairs."""

    task: str
    prompt: str
    provider: str
    model: str
    thinking: str
    temperature: str
    output_format: OutputFormat
    repairs: int = 0

    def meta(self) -> dict[str, str]:
        return {
            "task": self.task,
            "prompt_id": self.prompt,
            "thinking": self.thinking,
            "temperature": self.temperature,
            "output_format": self.output_format,
            "repairs": str(self.repairs),
        }

    def log(self) -> None:
        log.info(
            "ai_generation",
            extra={"provider": self.provider, "model": self.model, **self.meta()},
        )


def temperature_label(temperature: float | None) -> str:
    return "default" if temperature is None else f"{temperature:g}"


__all__ = [
    "STANDBY_THINKING",
    "TASKS",
    "THINKING_HEADROOM_TOKENS",
    "THINKING_ROOM_TOKENS",
    "GenerationRecord",
    "OutputFormat",
    "TaskSettings",
    "ceiling",
    "prompt_fingerprint",
    "sent_temperature",
    "task_settings",
    "temperature_label",
]
