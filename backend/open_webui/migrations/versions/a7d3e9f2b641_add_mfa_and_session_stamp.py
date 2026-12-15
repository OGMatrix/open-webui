"""add MFA state and account session stamps

Revision ID: a7d3e9f2b641
Revises: a3f1c8d24e70
"""

import sqlalchemy as sa
from alembic import op

revision = 'a7d3e9f2b641'
down_revision = 'a3f1c8d24e70'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('auth', sa.Column('mfa', sa.JSON(), nullable=True))
    op.add_column('auth', sa.Column('session_stamp', sa.Text(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('auth') as batch:
        batch.drop_column('session_stamp')
        batch.drop_column('mfa')
