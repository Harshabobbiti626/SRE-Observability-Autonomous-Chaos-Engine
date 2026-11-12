.PHONY: install build test validate sim-chaos kind-up kind-down

install:
	npm install

build:
	npm run build

test:
	npm test

validate:
	npm run validate:manifests

sim-chaos: build
	npm run sim:chaos

kind-up:
	bash scripts/bootstrap-kind.sh

kind-down:
	kind delete cluster --name sre-chaos-engine

