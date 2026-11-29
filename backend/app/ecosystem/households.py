"""Households API: a user and the people they share data with (at most one household per user).

Creating, joining, leaving and removing members run as database functions (atomic, and an
invite is only visible to members under RLS); their errors arrive as HTTP errors (`HH404` → 404).
"""

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, status
from pydantic import BaseModel, Field, StringConstraints

from app.core.supabase import Supabase, SupabaseDep, parallel

router = APIRouter(prefix="/households", tags=["households"])

HOUSEHOLDS = "households"
MEMBERS = "household_members"
INVITES = "household_invites"

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Color = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]
InviteCode = Annotated[str, StringConstraints(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")]


class Member(BaseModel):
    user_id: UUID
    role: Literal["owner", "member"]
    color: str
    joined_at: datetime
    name: str = Field(description="Display name, or the start of the email when there is none")
    email: str | None
    is_me: bool


class Invite(BaseModel):
    code: str
    created_at: datetime
    expires_at: datetime


class Household(BaseModel):
    id: UUID
    name: str
    my_role: Literal["owner", "member"]
    members: list[Member]
    invites: list[Invite]


class HouseholdIn(BaseModel):
    name: Name


class ColorIn(BaseModel):
    color: Color


class JoinIn(BaseModel):
    code: InviteCode


class InvitePreview(BaseModel):
    household_id: UUID
    household_name: str
    invited_by: str | None
    member_count: int
    expires_at: datetime


def member_name(row: dict[str, Any]) -> str:
    if row.get("display_name"):
        return str(row["display_name"])
    return str(row.get("email") or "Member").split("@")[0]


def rpc(db: Supabase, function: str, **args: Any) -> Any:
    return db.rest("POST", f"rpc/{function}", json=args)


def load_household(db: Supabase) -> Household | None:
    """The caller's household with members and open invites, or None."""
    households, members, invites = parallel(
        lambda: db.rest("GET", HOUSEHOLDS, params={"select": "id,name"}),
        lambda: rpc(db, "household_member_list"),
        lambda: db.rest(
            "GET",
            INVITES,
            params={
                "select": "code,created_at,expires_at",
                "used_by": "is.null",
                "expires_at": f"gte.{datetime.now().astimezone().isoformat()}",
                "order": "created_at.desc",
            },
        ),
    )
    if not households:
        return None
    me = next((m for m in members if m["user_id"] == db.user_id), None)
    return Household(
        id=households[0]["id"],
        name=households[0]["name"],
        my_role=me["role"] if me else "member",
        members=[
            Member(**{k: m[k] for k in ("user_id", "role", "color", "joined_at", "email")},
                   name=member_name(m), is_me=m["user_id"] == db.user_id)
            for m in members
        ],
        invites=[Invite(**i) for i in invites],
    )


def household_or_404(db: Supabase) -> Household:
    household = load_household(db)
    if household is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "You are not in a household")
    return household


@router.get("/me", response_model=Household | None)
def read_my_household(db: SupabaseDep) -> Household | None:
    return load_household(db)


@router.post("", response_model=Household, status_code=status.HTTP_201_CREATED)
def create_household(body: HouseholdIn, db: SupabaseDep) -> Household:
    rpc(db, "create_household", p_name=body.name)
    return household_or_404(db)


@router.patch("/me", response_model=Household)
def rename_household(body: HouseholdIn, db: SupabaseDep) -> Household:
    household = household_or_404(db)
    if household.my_role != "owner":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the household owner can rename it")
    db.rest("PATCH", HOUSEHOLDS, params={"id": f"eq.{household.id}", "select": "id"}, json={"name": body.name})
    return household_or_404(db)


@router.patch("/me/color", response_model=Household)
def set_my_color(body: ColorIn, db: SupabaseDep) -> Household:
    updated = db.rest("PATCH", MEMBERS, params={"user_id": f"eq.{db.user_id}", "select": "user_id"}, json={"color": body.color})
    if not updated:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "You are not in a household")
    return household_or_404(db)


@router.post("/me/invites", response_model=Invite, status_code=status.HTTP_201_CREATED)
def create_invite(db: SupabaseDep) -> Invite:
    household = household_or_404(db)
    row = db.rest("POST", INVITES, params={"select": "code,created_at,expires_at"}, json={"household_id": str(household.id)})
    return Invite(**row[0])


@router.delete("/me/invites/{code}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_invite(code: InviteCode, db: SupabaseDep) -> Response:
    deleted = db.rest("DELETE", INVITES, params={"code": f"eq.{code}", "select": "code"})
    if not deleted:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invite not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/invites/{code}", response_model=InvitePreview)
def preview_invite(code: InviteCode, db: SupabaseDep) -> InvitePreview:
    rows = rpc(db, "household_invite_preview", p_code=code)
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This invite link is invalid, used or expired")
    return InvitePreview(**rows[0])


@router.post("/join", response_model=Household)
def join_household(body: JoinIn, db: SupabaseDep) -> Household:
    rpc(db, "join_household", p_code=body.code)
    return household_or_404(db)


@router.post("/me/leave", status_code=status.HTTP_204_NO_CONTENT)
def leave_household(db: SupabaseDep) -> Response:
    rpc(db, "leave_household")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/me/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(user_id: UUID, db: SupabaseDep) -> Response:
    rpc(db, "remove_household_member", p_user_id=str(user_id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
