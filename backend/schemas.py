from pydantic import BaseModel, field_validator


class AnalyzeRequest(BaseModel):
    client_message: str

    @field_validator("client_message")
    @classmethod
    def validate_client_message(cls, value):
        if not value.strip():
            raise ValueError("Client message cannot be empty.")

        return value