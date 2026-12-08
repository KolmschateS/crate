import json
import subprocess
import sys
import threading

import pytest

from crate import store


def test_read_gives_the_default_for_a_missing_file(tmp_path):
    assert store.read(tmp_path / "nope.json", {"a": 1}) == {"a": 1}


def test_read_and_update_refuse_a_corrupt_file_and_leave_it(tmp_path):
    path = tmp_path / "x.json"
    path.write_text('{"half":')
    with pytest.raises(ValueError):
        store.read(path, {})
    with pytest.raises(ValueError):
        store.update(path, lambda d: d.update(a=1))
    assert path.read_text() == '{"half":'


def test_update_starts_from_an_empty_object_and_returns_fn_result(tmp_path):
    path = tmp_path / "x.json"
    assert store.update(path, lambda d: d.update(n="ä") or "done") == "done"
    assert path.read_text() == '{\n  "n": "ä"\n}'


def test_write_replaces_the_content_and_can_be_compact(tmp_path):
    path = tmp_path / "x.json"
    path.write_text('{"old": 1}')
    store.write(path, {"a": [1, 2]}, indent=None)
    assert path.read_text() == '{"a": [1, 2]}'


def test_write_replaces_a_corrupt_file(tmp_path):
    path = tmp_path / "x.json"
    path.write_text('{"half":')
    store.write(path, {"a": 1})
    assert store.read(path, {}) == {"a": 1}


def test_crash_mid_write_leaves_the_original_intact(tmp_path, monkeypatch):
    path = tmp_path / "x.json"
    store.write(path, {"v": 1})

    def crash(*a):
        raise OSError("power cut")

    monkeypatch.setattr(store.os, "replace", crash)
    with pytest.raises(OSError):
        store.write(path, {"v": 2})
    assert json.loads(path.read_text()) == {"v": 1}
    assert json.loads((tmp_path / "x.json.tmp").read_text()) == {"v": 2}


def bump(data):
    data["n"] = data.get("n", 0) + 1


def test_threads_lose_no_update(tmp_path):
    path = tmp_path / "x.json"
    threads = [threading.Thread(target=lambda: [store.update(path, bump) for _ in range(20)]) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert store.read(path, {}) == {"n": 160}


def test_processes_lose_no_update(tmp_path):
    path = tmp_path / "x.json"
    code = (
        "import sys\nfrom crate import store\n"
        "for _ in range(20):\n"
        "    store.update(sys.argv[1], lambda d: d.update(n=d.get('n', 0) + 1))\n"
    )
    procs = [subprocess.Popen([sys.executable, "-c", code, str(path)]) for _ in range(4)]
    assert [p.wait(60) for p in procs] == [0] * 4
    assert store.read(path, {}) == {"n": 80}
