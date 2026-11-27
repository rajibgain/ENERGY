"""add per-user session version for logout and credential recovery

Revision ID: b9412eb49a4d
Revises: 5d7c26b5329f
Create Date: 2026-11-27
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "b9412eb49a4d"
down_revision: Union[str, Sequence[str], None] = "5d7c26b5329f"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    user_columns = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("users")}
    if "session_version" not in user_columns:
        op.add_column(
            "users",
            sa.Column("session_version", sa.Integer(), nullable=False, server_default="0"),
        )


def downgrade() -> None:
    op.drop_column("users", "session_version")
