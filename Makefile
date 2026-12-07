.PHONY: setup audio start dev test lint

setup:
	uv sync
	cd app && bun install

# Optional audio analysis: Essentia, Chromaprint's fpcalc and the (non-commercial) models into ~/Music/Crate/.crate/models.
audio:
	uv sync --extra audio
	@if command -v brew >/dev/null; then brew list chromaprint >/dev/null 2>&1 || brew install chromaprint; \
	else echo "No Homebrew: install Chromaprint's fpcalc yourself for crate dupes."; fi
	uv run --extra audio crate audio-models

start:
	cd app && bun run crate

dev:
	cd app && bun run dev

test:
	uv run pytest
	cd app && bun run test

lint:
	uv run ruff check .
	uv run ruff format --check .
	cd app && bun run lint
