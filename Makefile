.PHONY: test typecheck demo

test:
	node --experimental-strip-types --test --test-concurrency=1 test/*.test.ts

typecheck:
	npx tsc --noEmit

demo:
	./bin/factory demo
