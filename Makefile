.PHONY: setup start dev test lint

setup:
	uv sync
	cd app && bun install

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
