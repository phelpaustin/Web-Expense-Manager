"""budget_excluded_categories

Categories the user left out of the overall budget (user_options.budget_excluded_categories).

Idempotent: a fresh database already got the column from 0001 (built from the models).

Revision ID: 0035_budget_excluded_categories
Revises: 0034_ignored_subscriptions
Create Date: 2026-12-20
"""
import sqlalchemy as sa

from alembic import op

revision = "0035_budget_excluded_categories"
down_revision = "0034_ignored_subscriptions"
branch_labels = None
depends_on = None


def _has_column() -> bool:
    inspector = sa.inspect(op.get_bind())
    return any(c["name"] == "budget_excluded_categories" for c in inspector.get_columns("user_options"))


def upgrade():
    if _has_column():
        return
    op.add_column("user_options", sa.Column("budget_excluded_categories", sa.JSON(), nullable=True))


def downgrade():
    if _has_column():
        with op.batch_alter_table("user_options") as batch:
            batch.drop_column("budget_excluded_categories")
