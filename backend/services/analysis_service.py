
import json
import re

from ai.ollama_service import generate_ai_response
from ai.analysis_prompt import build_analysis_prompt
from ai.evidence_validator import validate_evidence


REQUIRED_FIELDS = [
    "confirmed",
    "unclear",
    "missing",
    "questions",
    "deliverables",
    "readiness",
]

VAGUE_TIMING_PATTERN = re.compile(
    r"\b(as soon as possible|asap|soon|shortly|quickly|urgently|urgent)\b",
    re.IGNORECASE,
)

SPECIFIC_TIMING_PATTERN = re.compile(
    r"\b(?:"
    r"within\s+\d+\s+(?:hours?|days?|weeks?|months?)"
    r"|within\s+(?:one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:hours?|days?|weeks?|months?)"
    r"|in\s+\d+\s+(?:hours?|days?|weeks?|months?)"
    r"|in\s+(?:one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:hours?|days?|weeks?|months?)"
    r"|by\s+(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)"
    r"|before\s+(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)"
    r")\b",
    re.IGNORECASE,
)

PERFORMANCE_VERBS = {
    "load", "loads", "loading",
    "respond", "responds", "responding",
    "process", "processes", "processing",
    "run", "runs", "running",
    "open", "opens", "opening",
    "render", "renders", "rendering",
    "search", "searches", "searching",
    "download", "downloads",
    "upload", "uploads",
    "execute", "executes",
    "start", "starts", "starting",
}

DELIVERY_WORDS = {
    "deadline", "delivery", "completion",
    "development", "turnaround", "timeline",
}

PERFORMANCE_WORDS = {
    "performance", "speed", "fast", "faster",
    "quick", "quickly", "load", "loads",
    "loading", "responsive", "response",
    "latency", "efficient", "metric", "metrics",
    "target",
}

VAGUE_WORDS = {
    "soon", "quickly", "quick", "asap",
    "urgent", "urgently", "shortly",
}

COLOR_WORDS = {
    "red", "blue", "green", "yellow", "orange",
    "purple", "pink", "black", "white", "gray",
    "grey", "brown", "beige", "gold", "silver",
    "navy", "teal", "maroon",
}


def words_in(text: str) -> list:
    return re.findall(r"[a-z0-9]+", text.casefold())


def normalize_text(text: str) -> str:
    return " ".join(words_in(text))


def is_deadline_label(requirement: str) -> bool:
    words = words_in(requirement)
    normalized = " ".join(words)

    return (
        "deadline" in words
        or "timeline" in words
        or "delivery date" in normalized
        or "completion date" in normalized
    )


def is_performance_requirement(requirement: str) -> bool:
    return bool(set(words_in(requirement)) & PERFORMANCE_WORDS)


def prepare_analysis_structure(analysis: dict) -> dict:
    if not isinstance(analysis, dict):
        raise RuntimeError("AI response must be a JSON object.")

    defaults = {
        "confirmed": [],
        "unclear": [],
        "missing": [],
        "questions": [],
        "deliverables": [],
        "readiness": {},
    }

    for field in REQUIRED_FIELDS:
        if field not in analysis:
            analysis[field] = defaults[field]

    for field in (
        "confirmed",
        "unclear",
        "missing",
        "questions",
        "deliverables",
    ):
        if not isinstance(analysis[field], list):
            raise RuntimeError(
                f"AI response field '{field}' must be a list."
            )

    if not isinstance(analysis["readiness"], dict):
        analysis["readiness"] = {}

    return analysis


def clean_items(analysis: dict) -> None:
    analysis["confirmed"] = [
        item for item in analysis["confirmed"]
        if (
            isinstance(item, dict)
            and isinstance(item.get("requirement"), str)
            and item["requirement"].strip()
            and isinstance(item.get("evidence"), str)
        )
    ]

    analysis["unclear"] = [
        item for item in analysis["unclear"]
        if (
            isinstance(item, dict)
            and isinstance(item.get("requirement"), str)
            and item["requirement"].strip()
            and isinstance(item.get("evidence"), str)
            and isinstance(item.get("issue"), str)
            and item["issue"].strip()
        )
    ]

    analysis["missing"] = [
        item for item in analysis["missing"]
        if (
            isinstance(item, dict)
            and isinstance(item.get("requirement"), str)
            and item["requirement"].strip()
            and isinstance(item.get("reason"), str)
            and item["reason"].strip()
        )
    ]

    analysis["deliverables"] = [
        item for item in analysis["deliverables"]
        if (
            isinstance(item, dict)
            and isinstance(item.get("item"), str)
            and item["item"].strip()
        )
    ]


def find_explicit_phrase(message: str, phrase: str):
    phrase = phrase.strip()

    if not phrase:
        return None

    pattern = re.compile(
        r"(?<!\w)" + re.escape(phrase) + r"(?!\w)",
        re.IGNORECASE,
    )

    match = pattern.search(message)
    return match.group(0) if match else None


def find_vague_delivery_timing(message: str):
    """Find vague delivery timing without confusing performance or service names."""

    for match in VAGUE_TIMING_PATTERN.finditer(message):
        word = match.group(0).casefold()

        # "Urgent care" describes a type of service, not a deadline.
        if word == "urgent":
            following = message[match.end():match.end() + 15]
            if re.match(r"\s+care\b", following, re.IGNORECASE):
                continue

        # A specific duration/date takes precedence over vague timing.
        specific_matches = list(SPECIFIC_TIMING_PATTERN.finditer(message))
        if any(
            specific.start() <= match.start() < specific.end()
            for specific in specific_matches
        ):
            continue

        start = match.start()
        context = message[max(0, start - 55):match.end() + 15]
        context_words = set(words_in(context))

        if context_words & PERFORMANCE_VERBS:
            continue

        return match.group(0)

    return None


def find_specific_deadline(message: str):
    match = SPECIFIC_TIMING_PATTERN.search(message)
    return match.group(0) if match else None


def remove_false_urgent_care_deadline(
    analysis: dict,
    original_message: str,
) -> None:
    """Remove 'urgent' as a deadline when it refers to urgent care."""

    urgent_care = re.search(
        r"\burgent\s+care\b",
        original_message,
        re.IGNORECASE,
    )

    if not urgent_care:
        return

    analysis["unclear"] = [
        item for item in analysis["unclear"]
        if not (
            is_deadline_label(item["requirement"])
            and item["evidence"].strip().casefold() == "urgent"
        )
    ]


def remove_deadline_uncertainty(analysis: dict) -> None:
    analysis["unclear"] = [
        item for item in analysis["unclear"]
        if not is_deadline_label(item["requirement"])
    ]


def ensure_specific_deadline(
    analysis: dict,
    evidence: str,
) -> None:
    if not evidence:
        return

    # Remove AI's incorrect unclear deadline classification.
    remove_deadline_uncertainty(analysis)

    existing = next(
        (
            item for item in analysis["confirmed"]
            if is_deadline_label(item["requirement"])
        ),
        None,
    )

    if existing:
        existing["requirement"] = "Deadline"
        existing["evidence"] = evidence
        return

    analysis["confirmed"].append({
        "requirement": "Deadline",
        "evidence": evidence,
    })


def ensure_vague_deadline(
    analysis: dict,
    evidence: str,
) -> None:
    if not evidence:
        return

    existing = next(
        (
            item for item in analysis["unclear"]
            if is_deadline_label(item["requirement"])
        ),
        None,
    )

    if existing:
        existing["requirement"] = "Deadline"
        existing["evidence"] = evidence
        return

    analysis["unclear"].append({
        "requirement": "Deadline",
        "evidence": evidence,
        "issue": "No specific completion date or timeframe is provided.",
    })


def remove_duplicate_classifications(analysis: dict) -> None:
    unclear_evidence = {
        normalize_text(item["evidence"])
        for item in analysis["unclear"]
    }

    analysis["confirmed"] = [
        item for item in analysis["confirmed"]
        if normalize_text(item["evidence"]) not in unclear_evidence
    ]


def remove_vague_timing_from_confirmed(analysis: dict) -> None:
    filtered = []

    for item in analysis["confirmed"]:
        requirement_words = set(words_in(item["requirement"]))
        evidence_words = set(words_in(item["evidence"]))

        has_vague_word = bool(
            requirement_words & VAGUE_WORDS
            or evidence_words & VAGUE_WORDS
        )

        is_delivery_requirement = bool(
            requirement_words & DELIVERY_WORDS
        )

        evidence_is_only_timing = (
            bool(evidence_words)
            and evidence_words <= VAGUE_WORDS
        )

        if has_vague_word and (
            is_delivery_requirement or evidence_is_only_timing
        ):
            continue

        filtered.append(item)

    analysis["confirmed"] = filtered


def remove_overlapping_performance_confirmations(
    analysis: dict,
) -> None:
    unclear_performance = [
        item for item in analysis["unclear"]
        if is_performance_requirement(item["requirement"])
    ]

    if not unclear_performance:
        return

    filtered = []

    for confirmed in analysis["confirmed"]:
        if not is_performance_requirement(confirmed["requirement"]):
            filtered.append(confirmed)
            continue

        confirmed_words = set(words_in(confirmed["requirement"]))

        overlaps = any(
            bool(
                confirmed_words
                & set(words_in(item["requirement"]))
                & PERFORMANCE_WORDS
            )
            for item in unclear_performance
        )

        if not overlaps:
            filtered.append(confirmed)

    analysis["confirmed"] = filtered


def remove_duplicate_confirmed_items(analysis: dict) -> None:
    """Prefer a specific confirmed requirement over a generic parent label."""

    items = analysis["confirmed"]
    keep = [True] * len(items)

    for i, first in enumerate(items):
        if not keep[i]:
            continue

        first_evidence = normalize_text(first["evidence"])
        first_words = set(words_in(first["requirement"]))

        for j, second in enumerate(items):
            if i == j or not keep[j]:
                continue

            second_evidence = normalize_text(second["evidence"])
            second_words = set(words_in(second["requirement"]))

            first_is_parent = (
                first_words < second_words
                and first_evidence in second_evidence
            )

            second_is_parent = (
                second_words < first_words
                and second_evidence in first_evidence
            )

            if first_is_parent:
                keep[i] = False
                break

            if second_is_parent:
                keep[j] = False

    analysis["confirmed"] = [
        item for item, should_keep in zip(items, keep)
        if should_keep
    ]


def requirement_is_explicit(
    requirement: str,
    message: str,
) -> bool:
    if find_explicit_phrase(message, requirement):
        return True

    requirement_words = words_in(requirement)

    if not requirement_words:
        return False

    message_words = set(words_in(message))

    return (
        len(requirement_words) > 1
        and all(word in message_words for word in requirement_words)
    )


def remove_explicit_items_from_missing(
    analysis: dict,
    original_message: str,
) -> None:
    analysis["missing"] = [
        item for item in analysis["missing"]
        if not requirement_is_explicit(
            item["requirement"],
            original_message,
        )
    ]


def remove_overlapping_missing_items(analysis: dict) -> None:
    """Remove missing items already covered by unclear requirements."""

    unclear_items = analysis["unclear"]
    filtered = []

    for missing in analysis["missing"]:
        missing_words = set(words_in(missing["requirement"]))
        duplicate = False

        for unclear in unclear_items:
            unclear_words = set(words_in(unclear["requirement"]))

            shared_performance_words = (
                missing_words
                & unclear_words
                & PERFORMANCE_WORDS
            )

            if shared_performance_words:
                duplicate = True
                break

        if not duplicate:
            filtered.append(missing)

    analysis["missing"] = filtered


def normalize_explicit_design_details(
    analysis: dict,
    original_message: str,
) -> None:
    """Do not ask again for colors explicitly supplied by the client."""

    filtered = []

    for item in analysis["unclear"]:
        requirement = item["requirement"].casefold()
        evidence_words = set(words_in(item["evidence"]))

        is_design_item = (
            "design" in requirement
            or "color" in requirement
            or "colour" in requirement
        )

        has_explicit_color = bool(evidence_words & COLOR_WORDS)

        if not (is_design_item and has_explicit_color):
            filtered.append(item)
            continue

        issue = item["issue"].casefold()

        # If the model mixed known colors with unknown layout details,
        # retain only the genuinely unspecified layout detail.
        if "layout" in issue:
            evidence = find_explicit_phrase(
                original_message,
                "design",
            )

            if evidence:
                item["requirement"] = "Layout details"
                item["evidence"] = evidence
                item["issue"] = (
                    "The layout details have not been specified."
                )
                filtered.append(item)

        # If it only questioned the already-stated colors, remove it.

    analysis["unclear"] = filtered


def ensure_explicit_deliverables_confirmed(
    analysis: dict,
    original_message: str,
) -> None:
    existing = {
        normalize_text(item["requirement"])
        for item in analysis["confirmed"]
    }

    for deliverable in analysis["deliverables"]:
        name = deliverable["item"].strip()
        status = str(
            deliverable.get("status", "")
        ).casefold()

        if status not in ("confirmed", "complete"):
            continue

        evidence = find_explicit_phrase(
            original_message,
            name,
        )

        if not evidence:
            continue

        normalized = normalize_text(name)

        if normalized in existing:
            continue

        analysis["confirmed"].append({
            "requirement": name,
            "evidence": evidence,
        })

        existing.add(normalized)

    remove_duplicate_confirmed_items(analysis)


def unique_requirements(items: list) -> list:
    seen = set()
    result = []

    for item in items:
        name = item["requirement"].strip()
        normalized = name.casefold()

        if normalized not in seen:
            result.append(name)
            seen.add(normalized)

    return result


def rebuild_draft_brief(analysis: dict) -> None:
    scope = unique_requirements([
        item for item in analysis["confirmed"]
        if not is_deadline_label(item["requirement"])
    ])

    pending = unique_requirements(
        analysis["unclear"] + analysis["missing"]
    )

    analysis["draft_brief"] = {
        "project_overview": (
            "; ".join(scope)
            if scope
            else "Project scope needs clarification."
        ),
        "scope": scope,
        "pending_decisions": pending,
    }


def filter_questions(analysis: dict) -> None:
    valid_requirements = {
        item["requirement"].strip().casefold()
        for section in ("confirmed", "unclear", "missing")
        for item in analysis[section]
    }

    confirmed_deadline = any(
        is_deadline_label(item["requirement"])
        for item in analysis["confirmed"]
    )

    pending_deadline = any(
        is_deadline_label(item["requirement"])
        for section in ("unclear", "missing")
        for item in analysis[section]
    )

    valid_questions = []
    seen = set()

    for question in analysis["questions"]:
        if not isinstance(question, dict):
            continue

        question_text = question.get("question")
        related = question.get("related_requirement")

        if (
            not isinstance(question_text, str)
            or not question_text.strip()
            or not isinstance(related, str)
            or related.strip().casefold() not in valid_requirements
            or question.get("priority") not in ("high", "medium", "low")
        ):
            continue

        if (
            confirmed_deadline
            and not pending_deadline
            and is_deadline_label(related)
        ):
            continue

        normalized = question_text.strip().casefold()

        if normalized not in seen:
            valid_questions.append(question)
            seen.add(normalized)

    analysis["questions"] = valid_questions


def add_missing_questions(analysis: dict) -> None:
    asked = {
        question["related_requirement"].strip().casefold()
        for question in analysis["questions"]
    }

    for item in analysis["unclear"] + analysis["missing"]:
        name = item["requirement"].strip()

        if name.casefold() in asked:
            continue

        if is_deadline_label(name):
            question_text = "By what date do you need this completed?"
            priority = "high"

        elif is_performance_requirement(name):
            question_text = (
                "What measurable performance target would you like?"
            )
            priority = "medium"

        elif "layout" in name.casefold():
            question_text = "What layout would you like for the design?"
            priority = "medium"

        else:
            question_text = f"Could you clarify: {name}?"
            priority = "medium"

        analysis["questions"].append({
            "question": question_text,
            "priority": priority,
            "related_requirement": name,
        })

        asked.add(name.casefold())


def calculate_readiness(analysis: dict) -> None:
    confirmed = analysis["confirmed"]
    unclear = analysis["unclear"]
    missing = analysis["missing"]

    if not confirmed:
        status = "not_ready_for_commitment"
        reason = "No confirmed project requirements have been established."

    elif unclear or missing:
        status = "clarification_required"
        reason = (
            "Some project requirements remain unclear or missing "
            "and need clarification before commitment."
        )

    else:
        status = "ready_for_discussion"
        reason = "All identified requirements have been confirmed."

    analysis["readiness"] = {
        "status": status,
        "reason": reason,
    }


def validate_final_analysis(analysis: dict) -> dict:
    for field in REQUIRED_FIELDS:
        if field not in analysis:
            raise RuntimeError(
                f"Final analysis is missing '{field}'."
            )

    brief = analysis.get("draft_brief")

    if not isinstance(brief, dict):
        raise RuntimeError("Draft brief must be an object.")

    for field in (
        "project_overview",
        "scope",
        "pending_decisions",
    ):
        if field not in brief:
            raise RuntimeError(
                f"Draft brief is missing '{field}'."
            )

    if (
        not isinstance(brief["project_overview"], str)
        or not isinstance(brief["scope"], list)
        or not isinstance(brief["pending_decisions"], list)
    ):
        raise RuntimeError("Draft brief has an invalid structure.")

    return analysis


def analyze_client_message(client_message: str) -> dict:
    if (
        not isinstance(client_message, str)
        or not client_message.strip()
    ):
        raise ValueError("Client message cannot be empty.")

    original_message = client_message.strip()

    prompt = build_analysis_prompt(original_message)
    raw_response = generate_ai_response(prompt)

    try:
        analysis = json.loads(raw_response)
    except json.JSONDecodeError as error:
        raise RuntimeError(
            "AI returned invalid JSON. Please try again."
        ) from error

    analysis = prepare_analysis_structure(analysis)

    analysis = validate_evidence(
        analysis,
        original_message,
    )

    clean_items(analysis)
    remove_false_urgent_care_deadline(
        analysis,
        original_message,
    )

    specific_deadline = find_specific_deadline(original_message)
    vague_timing = find_vague_delivery_timing(original_message)

    # Specific dates/durations are confirmed, not unclear.
    if specific_deadline:
        ensure_specific_deadline(
            analysis,
            specific_deadline,
        )
    elif vague_timing:
        ensure_vague_deadline(
            analysis,
            vague_timing,
        )

    normalize_explicit_design_details(
        analysis,
        original_message,
    )

    remove_duplicate_classifications(analysis)
    remove_vague_timing_from_confirmed(analysis)
    remove_overlapping_performance_confirmations(analysis)

    remove_explicit_items_from_missing(
        analysis,
        original_message,
    )

    remove_overlapping_missing_items(analysis)

    ensure_explicit_deliverables_confirmed(
        analysis,
        original_message,
    )

    remove_duplicate_confirmed_items(analysis)

    filter_questions(analysis)
    add_missing_questions(analysis)

    rebuild_draft_brief(analysis)
    calculate_readiness(analysis)

    return validate_final_analysis(analysis)
