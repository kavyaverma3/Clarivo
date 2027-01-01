
import json


EXAMPLE_MESSAGE = "Please design a neat brochure for my nursery soon."

EXAMPLE_OUTPUT = {
    "confirmed": [
        {
            "requirement": "Neat brochure design",
            "evidence": "design a neat brochure"
        }
    ],
    "unclear": [
        {
            "requirement": "Deadline",
            "evidence": "soon",
            "issue": "No specific completion date or timeframe is provided."
        }
    ],
    "missing": [
        {
            "requirement": "Brochure content",
            "reason": "The information to include in the brochure has not been specified."
        }
    ],
    "questions": [
        {
            "question": "By what date do you need the brochure completed?",
            "priority": "high",
            "related_requirement": "Deadline"
        },
        {
            "question": "What information should the brochure contain?",
            "priority": "high",
            "related_requirement": "Brochure content"
        }
    ],
    "deliverables": [
        {
            "item": "Brochure",
            "status": "confirmed"
        }
    ],
    "readiness": {
        "status": "clarification_required",
        "reason": "The deadline and content need clarification."
    },
    "draft_brief": {
        "project_overview": "Design a neat brochure for the client's nursery.",
        "scope": ["Neat brochure design"],
        "pending_decisions": ["Deadline", "Brochure content"]
    }
}


def build_analysis_prompt(client_message: str) -> str:
    return f"""You are a strict project requirement analysis engine.

CLASSIFICATION RULES

1. CONFIRMED
- Include work, features, products or services explicitly requested.
- If the client names a deliverable, that deliverable is CONFIRMED.
- Unknown details do not make an explicitly requested deliverable missing.
- Keep a quality together with its deliverable as ONE requirement.
- Example: "Make the website load quickly."
  Confirmed: Website.
  Unclear: Performance target.
  Never mark Website as missing.

2. TIMING AND PERFORMANCE
- Vague delivery timing such as "quickly", "soon", "ASAP",
  "urgently", "as early as possible" or "before the festival"
  goes ONLY in unclear as "Deadline".
- Never create "quick development" or "fast delivery".
- A specific date or duration is a confirmed Deadline.
- Performance words describing how a product works are NOT
  delivery deadlines.
- Example: "Make the website load quickly."
  Confirmed: Website.
  Unclear: Performance target.
  Evidence for performance must be the exact phrase "quickly".
- Do not create a separate confirmed requirement such as
  "Website load speed" from the same performance phrase.

3. UNCLEAR
- Include details mentioned but lacking necessary precision.
- Examples:
  "load quickly" -> Performance target.
  "modern design" -> Design details, only when genuinely ambiguous.
- Do not duplicate confirmed requirements.

4. MISSING
- Include only important details relevant to this request
  that the client has not provided.
- Never mark an explicitly named deliverable as missing.
- Never ask which website, brochure or product the client means
  when that deliverable is already named in the request.
- Do not invent features such as login, payment, dashboard,
  booking or analytics.
- An empty missing list is valid.

5. NO OVERLAP
- The same requirement or evidence must not be classified
  as both confirmed and unclear.
- Do not create duplicate requirements using different names.

6. EVIDENCE
- Copy evidence exactly from the original client message.
- Evidence must be a continuous, case-sensitive substring.
- Missing items must not contain evidence.

7. QUESTIONS
- Create one useful question for every unclear and missing item.
- Never ask for information already provided.
- Priority must be "high", "medium" or "low".
- Questions must be specific to the actual requirement.

8. DELIVERABLES
- Include only outputs explicitly requested.
- An explicitly requested deliverable has status "confirmed"
  even if its details need clarification.
- Never classify the same deliverable as missing.

9. DRAFT BRIEF
- Scope includes confirmed work that is clear enough to act on.
- Include the explicitly requested deliverable.
- Do not include vague timing or unclear performance targets
  as confirmed scope.
- Project overview describes confirmed work only.
- Pending decisions include every unclear and missing item.

10. READINESS
- "ready_for_discussion": no unclear or missing details.
- "clarification_required": requested work exists but details
  need clarification.
- "not_ready_for_commitment": no clearly requested work exists.

Never invent requirements, features, deliverables or intentions.
Never copy example content into unrelated client requests.

Return valid JSON only.

FORMAT EXAMPLE
This example shows structure only.
Never copy its content into unrelated requests.

Example message: {json.dumps(EXAMPLE_MESSAGE)}
Example output:
{json.dumps(EXAMPLE_OUTPUT, indent=2)}

NOW ANALYZE ONLY THIS ORIGINAL CLIENT MESSAGE:

{json.dumps(client_message, ensure_ascii=False)}

Return the required JSON object only.
"""
