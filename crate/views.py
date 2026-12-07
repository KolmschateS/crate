"""Saved Library views in views.json next to the state: {views: {<id>: {name, filters, sort, exportToRekordbox,
trackIds, updatedAt}}}. The app builds each view (and its trackIds snapshot); rekordbox-write exports those with
exportToRekordbox into 04 Crates."""

from crate.records import update

KEYS = {"name", "filters", "sort", "exportToRekordbox", "trackIds", "updatedAt"}


def store(path, body):
    """Store body's view under its id, or delete it when view is null; returns an error message or None."""
    if not isinstance(body, dict) or not isinstance(body.get("id"), str) or not body["id"]:
        return "body must be {id, view: {name, filters, sort, exportToRekordbox, trackIds, updatedAt} | null}"
    view = body.get("view")
    if view is not None and not (isinstance(view, dict) and KEYS <= view.keys()):
        return f"view must have {', '.join(sorted(KEYS))}"

    def fn(data):
        views = data.setdefault("views", {})
        if view is None:
            views.pop(body["id"], None)
        else:
            views[body["id"]] = {k: view[k] for k in KEYS}

    update(path, fn)
    return None
