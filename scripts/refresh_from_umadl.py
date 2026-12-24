#!/usr/bin/env python3
"""Keep the Japanese game files, artwork cache and catalog candidate current without a game install.

Each run:
  1. downloads whatever the current game version added or changed (umadl sync --latest);
  2. presents the files as a read-only game root, so the existing catalog and artwork tools work on them;
  3. if the master database changed, stages a catalog candidate through maintenance.preview_catalog_refresh;
  4. if the asset index changed, refreshes the private artwork cache.

It never publishes: data/ja changes only when a reviewed candidate is published.
Run it with the image extractor's Python environment (UnityPy, Pillow, lz4).
"""
from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import lz4.frame

REPO_ROOT = Path(__file__).resolve().parents[1]
MCP_SERVER = REPO_ROOT / "plugin-package" / "uma-build-advisor" / "mcp-server" / "dist" / "index.js"
# The categories the artwork extractor looks names up in, plus the master database.
INDEX_CATEGORIES = "master,supportcard,chara,uianimation"
MASTER_ASSET = "master.mdb.lz4"
# Catalog fields that depend on the translation set or GameTora rather than on game data.
NON_GAME_FIELDS = {"en", "en_status", "en_source", "name", "skill_name", "search_names", "gametora", "story_asset"}


def log(message: str) -> None:
    print(message, flush=True)


def sha256_file(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read_json(path: Path) -> dict[str, Any]:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_bytes(data)
    os.replace(temporary, path)


def link(path: Path, target: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_symlink():
        if path.readlink() == target:
            return
        path.unlink()
    path.symlink_to(target)


def sync(umadl: Path, assets: Path, max_failures: int) -> str:
    """Download the current version and return its root manifest hash."""
    started = datetime.now(timezone.utc)
    result = subprocess.run([umadl, "sync", "--latest", "--out", assets])
    state = read_json(assets / "state" / "last-run.json")
    # umadl stamps nanoseconds; seconds are enough to tell this run from an earlier one.
    finished = datetime.fromisoformat(state["at"][:19] + "+00:00") if state.get("at") else None
    if finished is None or finished < started.replace(microsecond=0):
        raise RuntimeError(f"umadl stopped before downloading (exit status {result.returncode})")
    if state["downloaded"] + state["failed"] < state["planned"]:
        raise RuntimeError("umadl was interrupted; the next run resumes the download")
    if state["failed"] > max_failures:
        raise RuntimeError(f"{state['failed']} files failed to download")
    if state["failed"]:
        log(f"warning: {state['failed']} files failed to download; the next run retries them")
    return state["root"]


def build_game_root(umadl: Path, assets: Path, root_hash: str, translations: Path, game_root: Path) -> tuple[Path, Path]:
    """Lay the downloads out like an install. Returns the master database and asset index paths."""
    persistent = game_root / "UmamusumePrettyDerby_Jpn_Data" / "Persistent"
    index = subprocess.run(
        [umadl, "index", "--root-hash", root_hash, "--out", assets, "--category", INDEX_CATEGORIES],
        check=True, stdout=subprocess.PIPE,
    ).stdout
    masters = [fields for fields in (line.split("\t") for line in index.decode("utf-8").splitlines()) if fields[1] == MASTER_ASSET]
    if len(masters) != 1:
        raise RuntimeError(f"expected one {MASTER_ASSET} in the asset index, found {len(masters)}")
    filename = masters[0][3]
    packed = assets / "dat" / filename[:2] / filename
    if packed.stat().st_size != int(masters[0][2]):
        raise RuntimeError("the master database was not downloaded completely")

    link(persistent / "dat", assets / "dat")
    # The catalog uses the published UmaTL text, not the private additions made on top of it.
    localized = game_root / "hachimi" / "localized_data_1"
    link(localized / "text_data_dict.json", translations / "translation_work" / "umatl_base" / "text_data_dict.json")
    link(localized / "assets", translations / "localized_data" / "assets")
    if not (localized / "text_data_dict.json").is_file():
        raise RuntimeError(f"no UmaTL text found under {translations}")

    master_path = persistent / "master" / "master.mdb"
    data = lz4.frame.decompress(packed.read_bytes())
    if not data.startswith(b"SQLite format 3\0"):
        raise RuntimeError("the master database did not unpack to an SQLite file")
    if not master_path.is_file() or sha256_file(master_path) != hashlib.sha256(data).hexdigest():
        write_atomic(master_path, data)
    index_path = persistent / "umadl-index.tsv"
    write_atomic(index_path, index)
    return master_path, index_path


def call_mcp_tool(node: str, game_root: Path, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    """Call one tool of the deployed MCP server over stdio."""
    environment = {**os.environ, "UMAMUSUME_GAME_ROOT": str(game_root), "UMABUILD_PYTHON": sys.executable}
    messages = [
        {"id": 1, "method": "initialize", "params": {
            "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "refresh-from-umadl", "version": "1"}}},
        {"method": "notifications/initialized"},
        {"id": 2, "method": "tools/call", "params": {"name": name, "arguments": arguments}},
    ]
    with subprocess.Popen([node, MCP_SERVER], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=environment) as process:
        assert process.stdin and process.stdout
        try:
            for message in messages:
                process.stdin.write(json.dumps({"jsonrpc": "2.0", **message}) + "\n")
            process.stdin.flush()
            for line in process.stdout:
                reply = json.loads(line)
                if reply.get("id") == 2:
                    if "error" in reply:
                        raise RuntimeError(f"{name}: {reply['error']}")
                    return json.loads(reply["result"]["content"][0]["text"])
        finally:
            process.terminate()
    raise RuntimeError(f"{name}: the MCP server exited without answering")


def game_facts(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: game_facts(item) for key, item in value.items() if key not in NON_GAME_FIELDS}
    if isinstance(value, list):
        return [game_facts(item) for item in value]
    return value


def same_game_facts(candidate: Path, published: Path) -> bool:
    """Whether two catalogs hold the same game records, whatever their English text."""
    def records(root: Path) -> set[str]:
        files = read_json(root / "manifest.json").get("generated_files", [])
        return {name for name in files if name.endswith(".json") and "/" in name and not name.startswith("indexes/")}

    names = records(candidate)
    if not names or names != records(published):
        return False
    for name in names:
        new, old = (candidate / name).read_bytes(), (published / name).read_bytes()
        if new != old and game_facts(json.loads(new)) != game_facts(json.loads(old)):
            return False
    return True


def stage_candidate(node: str, game_root: Path, master_sha256: str, state_path: Path) -> Path | None:
    """Stage a catalog candidate for a new master. Returns its root, or None if the published catalog is current."""
    if read_json(REPO_ROOT / "data" / "ja" / "manifest.json").get("source", {}).get("master_sha256") == master_sha256:
        log("catalog: the published catalog matches the current game data")
        return None
    state = read_json(state_path)
    if state.get("master_sha256") == master_sha256 and state.get("matches_published"):
        log("catalog: the published catalog has the same game records")
        return None
    if state.get("master_sha256") == master_sha256 and Path(state["catalog_root"]).is_dir():
        log(f"catalog: candidate {state['candidate_id']} is still waiting for review")
        return Path(state["catalog_root"])
    result = call_mcp_tool(node, game_root, "maintenance.preview_catalog_refresh", {"server": "ja"})
    if result.get("status") != "candidate_ready_for_review":
        raise RuntimeError(f"catalog candidate failed: {result.get('error') or result.get('message') or result}")
    if result["source_master_sha256"] != master_sha256:
        raise RuntimeError("the catalog candidate was built from a different master database")
    # An installed game's master.mdb hashes differently from the CDN's copy of the same version,
    # so a catalog published from Windows can already be current.
    candidate = Path(result["catalog_root"])
    if same_game_facts(candidate, REPO_ROOT / "data" / "ja"):
        shutil.rmtree(candidate.parent)
        write_atomic(state_path, json.dumps({"master_sha256": master_sha256, "matches_published": True}, indent=2).encode() + b"\n")
        log("catalog: the published catalog has the same game records; candidate discarded")
        return None
    summary = {key: result[key] for key in ("candidate_id", "catalog_root", "counts", "coverage_status", "blocking_issues")}
    write_atomic(state_path, json.dumps({"master_sha256": master_sha256, **summary}, indent=2).encode() + b"\n")
    log(f"catalog: staged {summary['candidate_id']} for review: {json.dumps(summary['counts'])}")
    return Path(summary["catalog_root"])


def refresh_artwork(node: str, game_root: Path, index_path: Path, catalog_root: Path | None, output_root: Path, workers: int) -> None:
    source = read_json(output_root / "manifest.json").get("source", {})
    if (source.get("metadata_index_sha256"), source.get("master_sha256")) == (
        sha256_file(index_path), sha256_file(index_path.parent / "master" / "master.mdb")):
        log("artwork: the cache is current")
        return
    command = [sys.executable, REPO_ROOT / "scripts" / "extract_game_images.py", "--all", "--game-root", game_root,
               "--output-root", output_root, "--node", node, "--workers", str(workers)]
    if catalog_root:
        command += ["--catalog-root", catalog_root]
    subprocess.run(command, check=True)


def main() -> int:
    data_home = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "uma-build-advisor"
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--assets", type=Path, default=Path("/mnt/Ext/umadl-assets"), help="umadl output directory")
    parser.add_argument("--umadl", type=Path, default=Path("/mnt/Ext/umadl-jp/bin/umadl"))
    parser.add_argument("--translations", type=Path, default=Path.home() / "Sources" / "hachimi-tl-en-plus", help="checkout holding the UmaTL text")
    parser.add_argument("--artwork", type=Path, default=data_home / "assets", help="private artwork cache")
    parser.add_argument("--node", default="node", help="Node.js 22.5 or newer")
    parser.add_argument("--workers", type=int, default=2, help="parallel image decoders")
    parser.add_argument("--max-failures", type=int, default=20, help="download failures to tolerate; they are retried next time")
    args = parser.parse_args()

    started = time.monotonic()
    if not (args.assets / "dat").is_dir():
        raise RuntimeError(f"{args.assets}/dat not found; is the drive mounted?")
    with (args.assets / "state" / "refresh.lock").open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("another refresh is running") from None
        game_root = args.assets / "game-root"
        root_hash = sync(args.umadl, args.assets, args.max_failures)
        master_path, index_path = build_game_root(args.umadl, args.assets, root_hash, args.translations, game_root)
        candidate = stage_candidate(args.node, game_root, sha256_file(master_path), args.assets / "state" / "catalog-candidate.json")
        refresh_artwork(args.node, game_root, index_path, candidate, args.artwork, args.workers)
    log(f"done in {time.monotonic() - started:.0f} s")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (RuntimeError, OSError, subprocess.CalledProcessError) as error:
        print(f"error: {error}", file=sys.stderr)
        sys.exit(1)
