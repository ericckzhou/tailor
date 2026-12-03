"""``tailor-mcp``: an MCP server on stdio that pal starts as a child process.

Run it as ``<repo>/backend/.venv/Scripts/python -m app.palbridge`` (or the ``tailor-mcp`` script).
It finds Tailor's data the way the app does: ``TAILOR_HOME`` from the shell or ``<repo>/.env``,
else ``<repo>/private``. stdout carries the protocol, so nothing else may print there.
"""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from mcp.server.fastmcp import FastMCP

from app.palbridge.tools import PalBridge

__all__ = ["build_server", "main"]

INSTRUCTIONS = (
    "Tailor tracks the user's job applications. list_applications gives their ids, companies, roles, "
    "dates and statuses so an email can be matched to one. suggest_status only proposes a change: "
    "the user accepts or dismisses it in Tailor. Suggest only what the email itself says."
)


def build_server(home: Path) -> FastMCP:
    bridge = PalBridge(home)
    server = FastMCP("tailor", instructions=INSTRUCTIONS)

    @server.tool()
    def list_applications(since: str | None = None) -> dict:
        """The user's applications (not deleted), newest first: id, company, role, date applied
        (YYYY-MM-DD), status and job link. Give since (YYYY-MM-DD) to leave out older ones."""
        return bridge.list_applications(since)

    @server.tool()
    def suggest_status(
        application_id: str,
        status: Literal["assessment", "interviewing", "offer", "rejected"],
        reason: str,
        message_id: str,
        email_date: str,
        event_date: str | None = None,
        event_time: str | None = None,
    ) -> dict:
        """Propose a new status for one application, read from one email. Nothing changes until the
        user accepts it in Tailor. reason: one line, at most 300 characters, in your own words.
        message_id: the Gmail message id. email_date: YYYY-MM-DD. event_date (YYYY-MM-DD) and
        event_time (HH:MM, local): only when the email gives them, for the interview or the
        assessment's or offer's deadline; never with rejected. Accepting adds them as a milestone.
        Returns outcome: created, duplicate (this email was already suggested) or not_forward (not
        a step on from its status)."""
        return bridge.suggest_status(
            application_id, status, reason, message_id, email_date, event_date, event_time
        )

    return server


def main() -> None:
    from app.core.config import Settings
    from app.core.dotenv import load_env_file

    load_env_file()
    build_server(Settings.from_env().home).run("stdio")
