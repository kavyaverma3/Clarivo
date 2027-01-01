
def validate_evidence(analysis: dict, original_message: str) -> dict:
    """
    Validate AI-generated evidence against the original client message.

    - Confirmed and unclear items require exact evidence.
    - Missing items must not contain evidence.
    - Original analysis data remains unchanged.
    """

    if not isinstance(analysis, dict):
        raise TypeError("Analysis must be a dictionary.")

    if not isinstance(original_message, str):
        raise TypeError("Original message must be a string.")

    validated = analysis.copy()

    def is_supported(item: dict) -> bool:
        if not isinstance(item, dict):
            return False

        evidence = item.get("evidence")

        return (
            isinstance(evidence, str)
            and bool(evidence.strip())
            and evidence in original_message
        )

    for section in ("confirmed", "unclear"):
        items = analysis.get(section)

        if not isinstance(items, list):
            validated[section] = []
            continue

        validated[section] = [
            item.copy()
            for item in items
            if is_supported(item)
        ]

    missing = analysis.get("missing")

    if not isinstance(missing, list):
        validated["missing"] = []
    else:
        validated["missing"] = [
            {
                key: value
                for key, value in item.items()
                if key != "evidence"
            }
            for item in missing
            if isinstance(item, dict)
        ]

    return validated
