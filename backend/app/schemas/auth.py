from pydantic import BaseModel


class ProviderOut(BaseModel):
    profile: str
    available: bool
    reason: str | None
    access_mode: str | None
    client_type: str | None
    verified: bool
    scope: str | None
    permission_summary: str | None
    permission_details: str | None
    privacy_url: str | None


class ProvidersOut(BaseModel):
    providers: list[ProviderOut]
    default_profile: str | None
    redirect_uri: str


class AccountOut(BaseModel):
    id: str
    email: str | None
    display_name: str | None
    client_profile: str
    access_mode: str
    connected: bool


class SessionOut(BaseModel):
    authenticated: bool
    account: AccountOut | None
