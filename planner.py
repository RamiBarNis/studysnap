"""StudyBrain study planner.

Takes a list of homework tasks and an available time budget, and returns a
structured plan: recommended order, total estimated time, Pomodoro sessions,
and an explanation of the ordering.

Task format (dict):
    {
        "name": "Math problem set",        # required
        "priority": "high",                # "high" | "medium" | "low" (default "medium")
        "difficulty": "hard",              # "hard" | "medium" | "easy" (default "medium")
        "estimated_minutes": 50,           # required, > 0
    }
"""

import json

POMODORO_MINUTES = 25
SHORT_BREAK_MINUTES = 5

PRIORITY_RANK = {"high": 0, "medium": 1, "low": 2}
DIFFICULTY_RANK = {"hard": 0, "medium": 1, "easy": 2}


def create_study_plan(tasks, available_minutes):
    """Build a study plan and return it as a JSON-serializable dict."""
    if available_minutes <= 0:
        raise ValueError("available_minutes must be positive")
    if not tasks:
        return {
            "study_order": [],
            "total_estimated_minutes": 0,
            "available_minutes": available_minutes,
            "fits_in_available_time": True,
            "pomodoro_plan": [],
            "focus_first": [],
            "explanation": "No tasks to plan — enjoy the free time!",
        }

    normalized = [_normalize_task(t, i) for i, t in enumerate(tasks)]

    # Rule 1 & 2: high priority first, then harder tasks earlier.
    # Shorter tasks break remaining ties so quick wins aren't buried.
    ordered = sorted(
        normalized,
        key=lambda t: (
            PRIORITY_RANK[t["priority"]],
            DIFFICULTY_RANK[t["difficulty"]],
            t["estimated_minutes"],
        ),
    )

    # Rule 3: split long tasks into Pomodoro sessions, tracking the running
    # time (work + short breaks) so we know what fits in the budget.
    pomodoro_plan = []
    elapsed = 0
    fits_cutoff = len(ordered)  # index of first task that no longer fully fits
    for idx, task in enumerate(ordered):
        sessions = _split_into_sessions(task["estimated_minutes"])
        task_time = task["estimated_minutes"] + SHORT_BREAK_MINUTES * (len(sessions) - 1)
        if elapsed + task_time > available_minutes and fits_cutoff == len(ordered):
            fits_cutoff = idx
        elapsed += task_time
        pomodoro_plan.append(
            {
                "task": task["name"],
                "sessions": len(sessions),
                "session_minutes": sessions,
                "task_minutes_with_breaks": task_time,
            }
        )

    total_with_breaks = elapsed
    fits = total_with_breaks <= available_minutes

    # Rule 4: if there isn't enough time, point at what to do first.
    if fits:
        focus_first = [t["name"] for t in ordered]
    else:
        focus_first = [t["name"] for t in ordered[: max(fits_cutoff, 1)]]

    return {
        "study_order": [
            {
                "name": t["name"],
                "priority": t["priority"],
                "difficulty": t["difficulty"],
                "estimated_minutes": t["estimated_minutes"],
            }
            for t in ordered
        ],
        "total_estimated_minutes": total_with_breaks,
        "available_minutes": available_minutes,
        "fits_in_available_time": fits,
        "pomodoro_plan": pomodoro_plan,
        "focus_first": focus_first,
        "explanation": _explain(ordered, fits, focus_first, total_with_breaks, available_minutes),
    }


def _normalize_task(task, index):
    name = task.get("name")
    if not name:
        raise ValueError(f"Task at index {index} is missing a name")
    minutes = task.get("estimated_minutes")
    if not isinstance(minutes, (int, float)) or minutes <= 0:
        raise ValueError(f"Task '{name}' needs a positive estimated_minutes")
    priority = str(task.get("priority", "medium")).lower()
    difficulty = str(task.get("difficulty", "medium")).lower()
    if priority not in PRIORITY_RANK:
        raise ValueError(f"Task '{name}' has invalid priority '{priority}'")
    if difficulty not in DIFFICULTY_RANK:
        raise ValueError(f"Task '{name}' has invalid difficulty '{difficulty}'")
    return {
        "name": name,
        "priority": priority,
        "difficulty": difficulty,
        "estimated_minutes": int(minutes),
    }


def _split_into_sessions(minutes):
    """Split a task into Pomodoro-sized work sessions (last one may be shorter)."""
    sessions = []
    remaining = minutes
    while remaining > 0:
        sessions.append(min(POMODORO_MINUTES, remaining))
        remaining -= POMODORO_MINUTES
    return sessions


def _explain(ordered, fits, focus_first, total, available):
    parts = [
        "Tasks are ordered by priority first, then difficulty, so urgent and "
        "hard work gets your freshest focus. Tasks longer than "
        f"{POMODORO_MINUTES} minutes are split into Pomodoro sessions with "
        f"{SHORT_BREAK_MINUTES}-minute breaks."
    ]
    if fits:
        parts.append(
            f"Everything fits: the plan takes {total} minutes of your "
            f"{available} available."
        )
    else:
        parts.append(
            f"The full plan needs {total} minutes but you only have {available}, "
            f"so focus on: {', '.join(focus_first)}. Reschedule the rest."
        )
    return " ".join(parts)


if __name__ == "__main__":
    demo_tasks = [
        {"name": "History reading", "priority": "low", "difficulty": "easy", "estimated_minutes": 30},
        {"name": "Math problem set", "priority": "high", "difficulty": "hard", "estimated_minutes": 60},
        {"name": "Chemistry lab report", "priority": "high", "difficulty": "medium", "estimated_minutes": 45},
        {"name": "Spanish vocab", "priority": "medium", "difficulty": "easy", "estimated_minutes": 20},
    ]
    print(json.dumps(create_study_plan(demo_tasks, 120), indent=2))
