BLOOD := .tools/blood

.PHONY: verify setup test check lint style example extended bench client client-build consumer

verify: style test check lint

setup:
	@./scripts/setup

test:
	$(BLOOD) test

consumer:
	@./scripts/consumer

client/node_modules/.package-lock.json: client/package.json client/package-lock.json
	npm --prefix client ci --ignore-scripts --no-audit --no-fund

client-build: client/node_modules/.package-lock.json
	npm --prefix client run build

client: client/node_modules/.package-lock.json
	@./scripts/client

check:
	$(BLOOD) check

lint:
	$(BLOOD) lint

style:
	@./scripts/style

example:
	@mkdir -p .local
	$(BLOOD) build --release events.main -o .local/events

extended: verify example
	$(BLOOD) test --release
	$(BLOOD) test --guard
	$(BLOOD) test -k 'retained suffix' --seeds 0:256
	$(BLOOD) bench --samples 5 --sums checksums.tsv

bench:
	$(BLOOD) bench --sums checksums.tsv
