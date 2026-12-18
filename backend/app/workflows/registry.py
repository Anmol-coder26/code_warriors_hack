"""Registry loading and validating declarative workflow JSON definitions."""

from __future__ import annotations

import json
from pathlib import Path

from backend.app.workflows.schema import WorkflowConfig


class WorkflowRegistry:
    """Loads, validates, and serves WorkflowConfig definitions from disk."""

    def __init__(self, workflows_dir: str | Path = Path("workflows")) -> None:
        self.workflows_dir = Path(workflows_dir)
        self._workflows: dict[str, WorkflowConfig] = {}
        self.reload()

    def reload(self) -> None:
        self._workflows.clear()
        if not self.workflows_dir.exists():
            return
        for path in sorted(self.workflows_dir.glob("*.json")):
            raw = json.loads(path.read_text(encoding="utf-8"))
            cfg = WorkflowConfig.model_validate(raw)
            self._workflows[cfg.workflow_id] = cfg

    def register(self, cfg: WorkflowConfig) -> None:
        self._workflows[cfg.workflow_id] = cfg

    def list_workflows(self) -> list[WorkflowConfig]:
        return list(self._workflows.values())

    def get(self, workflow_id: str) -> WorkflowConfig:
        if workflow_id not in self._workflows:
            raise KeyError(
                f"Unknown workflow_id '{workflow_id}'. Available: {list(self._workflows.keys())}"
            )
        return self._workflows[workflow_id]
