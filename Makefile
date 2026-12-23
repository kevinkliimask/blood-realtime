BLOOD := .tools/blood

.PHONY: verify setup test check lint style extended bench

verify: style test check lint

setup:
	@./scripts/setup

test:
	$(BLOOD) test

check:
	$(BLOOD) check

lint:
	$(BLOOD) lint

style:
	@./scripts/style

extended: verify
	$(BLOOD) test --release
	$(BLOOD) test --guard
	$(BLOOD) test -k 'retained suffix' --seeds 0:256
	$(BLOOD) bench --samples 5 --sums checksums.tsv

bench:
	$(BLOOD) bench --sums checksums.tsv
