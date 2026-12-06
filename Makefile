.PHONY: up down test lint seed scan-secrets

up:
	docker compose up --build

down:
	docker compose down

test:
	pnpm test

lint:
	pnpm lint

seed:
	@echo "Seed script will be added with the backend setup"

scan-secrets:
	@set +e; \
		version="$$(gitleaks version 2>&1)"; \
		case "$$version" in *"8.24.2"*) ;; *) echo "scan-secrets requires Gitleaks v8.24.2 (found: $$version)"; exit 2;; esac; \
		git ls-files -z --cached --others --exclude-standard | xargs -0 -n 1 gitleaks dir --redact=100 --no-banner --log-level=error --config=.gitleaks.toml; worktree_status=$$?; \
		gitleaks git --redact=100 --config=.gitleaks.toml .; history_status=$$?; \
		if [ $$worktree_status -ne 0 ] || [ $$history_status -ne 0 ]; then \
			echo "Secret scan failed or found potential secrets; values were redacted."; \
			exit 1; \
		fi
