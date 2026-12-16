# WealthLens Architecture

WealthLens is a three-service financial analytics product. The frontend handles product experience, the backend owns auth-aware data orchestration, and the Python service owns forecasting, scoring, anomaly detection, and LLM grounding.

## High-Level System

```mermaid
flowchart TD
    Browser["Browser"] --> Frontend["Frontend: Next.js App Router"]
    Frontend --> Clerk["Clerk"]
    Frontend --> Backend["Backend: Fastify + TypeScript"]
    Backend --> Prisma["Prisma ORM"]
    Prisma --> Postgres[("PostgreSQL")]
    Backend --> Plaid["Plaid Sandbox"]
    Backend --> AI["AI Service: FastAPI"]
    AI --> Analytics["Pandas + NumPy + Scikit-learn"]
    AI --> Claude["Anthropic Claude Haiku 4.5<br/>(tool-calling loop)"]
    AI --> OpenAI["OpenAI text-embedding-3-small"]
    AI --> Gemini["Google Gemini<br/>(weekly report narrative)"]
    AI --> Postgres
    Postgres --> KB[("KbDocument / KbChunk<br/>pgvector cosine")]
    Claude -. "personal-data tools via signed JWT" .-> Backend
```

## Service Boundaries

### Frontend

The frontend is responsible for the user-facing product:

- Landing page and public demo mode
- Clerk sign-in and sign-up pages
- Authenticated app shell and sidebar navigation
- Dashboard, transactions, subscriptions, health, advisor, reports, and settings pages
- Plaid Link launch flow
- Recharts visualizations
- Advisor chat interface and report presentation

The frontend talks only to the backend API. It does not call Plaid, PostgreSQL, Anthropic, OpenAI, or Gemini directly.

### Backend

The backend is the trusted application layer:

- Verifies Clerk sessions
- Upserts Clerk users into PostgreSQL
- Creates Plaid Link tokens
- Exchanges Plaid public tokens for access tokens
- Syncs Plaid accounts, balances, and transactions
- Normalizes financial records into Prisma models
- Routes analytics requests to the Python service
- Persists advisor chat history
- Provides settings controls for sandbox cleanup and Plaid disconnect
- Falls back to TypeScript analytics if the Python service is unavailable

Route layout: auth and Plaid handlers live in `modules/auth/routes.ts` and `modules/plaid/routes.ts`; advisor handlers live in `modules/chat/` (`advisor-routes.ts`, `tool-routes.ts`). The remaining product, profile, and settings routes are still registered inline in `routes/index.ts`; the other `modules/<domain>/` directories are empty placeholders.

### AI Service

The Python service owns analytics and AI composition:

- Financial health scoring
- Cash-flow forecasting
- Safe-to-spend calculation
- Weekly report metrics
- Goal planning calculations
- Advisor context generation
- Transaction categorization suggestions
- RAG advisor loop (Anthropic Claude Haiku 4.5 with six typed tools: `searchDocs`, `getTransactions`, `getSubscriptions`, `getBalance`, `getInsights`, `getForecast`)
- Knowledge-base ingest pipeline (OpenAI embeddings → pgvector `KbChunk` rows)
- Weekly report narrative via Google Gemini (`llm/service.py`, `GEMINI_API_KEY`, default model `gemini-2.5-flash`); the same module refines answers on the legacy `/analytics/chat` path
- Transaction anomaly detection (`anomaly/`, scikit-learn IsolationForest over amount + one-hot category) with an offline evaluation harness (`anomaly/evaluate.py`). Not yet exposed through an API route.

LLM providers by job:

| Job | Provider | Module | Key |
|-----|----------|--------|-----|
| RAG advisor (`/rag/answer`) | Anthropic Claude Haiku 4.5 | `rag/answer.py` | `ANTHROPIC_API_KEY` |
| Knowledge-base embeddings | OpenAI `text-embedding-3-small` | `rag/embed.py` | `OPENAI_API_KEY` |
| Weekly report summary, legacy chat refinement | Google Gemini | `llm/service.py` | `GEMINI_API_KEY` or `GOOGLE_API_KEY` |

Claude Haiku is invoked after deterministic analytics compute the numeric truth. If `ANTHROPIC_API_KEY` is missing, `/rag/answer` returns a configured fallback message and deterministic analytics keep working. `searchDocs` runs locally in the AI service against pgvector; the five personal-data tools proxy back to the backend over a short-lived HS256 JWT signed with `ADVISOR_TOOL_SECRET`.

Every AI service route except `/health` requires a JWT signed by the backend with that same secret. `/rag/answer` takes the per-user tool JWT; `/analytics/*` takes a separate token with its own audience. Without the secret the AI service rejects requests (503), so the advisor is unavailable and analytics use the TypeScript fallback.

## Data Flow

### Plaid Connection

```mermaid
sequenceDiagram
    participant User
    participant Frontend
    participant Backend
    participant Plaid
    participant Postgres

    User->>Frontend: Click Connect bank
    Frontend->>Backend: POST /api/plaid/link-token
    Backend->>Plaid: Create Link token
    Plaid-->>Backend: link_token
    Backend-->>Frontend: link_token
    User->>Plaid: Complete Plaid Link
    Plaid-->>Frontend: public_token
    Frontend->>Backend: POST /api/plaid/exchange-public-token
    Backend->>Plaid: Exchange public token
    Backend->>Postgres: Store Plaid item and accounts
```

### Transaction Sync

```mermaid
sequenceDiagram
    participant Frontend
    participant Backend
    participant Plaid
    participant Postgres

    Frontend->>Backend: POST /api/plaid/sync
    Backend->>Plaid: Fetch accounts and transactions
    Backend->>Backend: Normalize amounts, direction, categories
    Backend->>Postgres: Upsert accounts and transactions
    Backend-->>Frontend: Sync summary
```

### Advisor Chat

```mermaid
sequenceDiagram
    participant User
    participant Frontend
    participant Backend
    participant AI
    participant Claude
    participant Postgres

    User->>Frontend: Ask financial question
    Frontend->>Backend: POST /api/advisor/answer
    Backend->>Backend: Sign short-lived HS256 tool JWT (userId claim)
    Backend->>AI: POST /rag/answer + x-tool-jwt header
    loop up to 8 iterations
        AI->>Claude: messages.create (system + tools + history)
        Claude-->>AI: tool_use blocks
        alt searchDocs
            AI->>Postgres: pgvector cosine search on KbChunk
            Postgres-->>AI: top-k chunks
        else personal-data tool
            AI->>Backend: POST /internal/advisor/tool + Bearer JWT
            Backend->>Postgres: Prisma query scoped to userId
            Postgres-->>Backend: rows
            Backend-->>AI: {data}
        end
    end
    Claude-->>AI: final answer with [n] markers
    AI-->>Backend: {answer, sources, toolTrace}
    Backend->>Postgres: Save chat history + snapshot
    Backend-->>Frontend: Advisor response with citations
```

## Data Model

Core Prisma models:

- `User` - Clerk-linked application user
- `PlaidItem` - Plaid item; `accessToken` is encrypted with AES-256-GCM (`lib/token-crypto.ts`, `PLAID_TOKEN_ENCRYPTION_KEY`)
- `Account` - Plaid account metadata and balances
- `Transaction` - normalized transaction history; `categoryOverridden` marks user-edited categories, which Plaid sync keeps
- `Subscription` - recurring merchant estimates
- `FinancialScore` - score snapshots and factors
- `Forecast` - forecast snapshots by horizon
- `Insight` - generated insight cards
- `ChatHistory` - persisted advisor conversation history
- `KbDocument` - knowledge-base source document for the RAG advisor
- `KbChunk` - embedded chunk of a `KbDocument` (pgvector, cosine search)

## Backend API Surface

Auth:

- `POST /api/auth/sync-user`
- `GET /api/auth/me`

Plaid:

- `GET /api/plaid/status`
- `POST /api/plaid/link-token`
- `POST /api/plaid/exchange-public-token`
- `POST /api/plaid/sync`
- `DELETE /api/plaid/items/:itemId`

Profile:

- `GET /api/profile`
- `PATCH /api/profile`

Product:

- `GET /api/dashboard/overview`
- `GET /api/transactions`
- `PATCH /api/transactions/:id/category`
- `GET /api/subscriptions`
- `POST /api/subscriptions`
- `PATCH /api/subscriptions/:id`
- `GET /api/financial-health`
- `GET /api/forecast`
- `GET /api/reports/weekly`

Advisor:

- `POST /api/advisor/answer` — RAG loop entrypoint (Clerk-authed)
- `POST /internal/advisor/tool` — JWT-gated callback for ai-service personal-data tools
- `GET /api/advisor/history`
- `DELETE /api/advisor/history`

Settings:

- `GET /api/settings/status`
- `DELETE /api/settings/plaid-connection`
- `DELETE /api/settings/sandbox-data`

Ops:

- `GET /health`

## AI Service API Surface

- `GET /health`
- `POST /analytics/score`
- `POST /analytics/forecast`
- `POST /analytics/insights`
- `POST /analytics/summary`
- `POST /analytics/report`
- `POST /analytics/chat` (deprecated — legacy path, gated behind `LEGACY_ADVISOR=1`)
- `POST /analytics/categorize`
- `POST /rag/answer` — RAG loop entrypoint invoked by the backend

## Analytics Strategy

### Financial Health

The score combines:

- Savings rate
- Spending volatility
- Subscription burden
- Emergency fund runway
- Forecast risk

### Forecasting

The forecast engine starts with deterministic time-series baselines using recent transaction behavior, balance data, and projected outflows. This keeps the MVP understandable and testable while leaving room for more advanced models later.

### Advisor Logic

Advisor questions are routed through analytics first:

- Purchase affordability questions use safe-to-spend and projected balances.
- Goal questions calculate target amount, deadline, monthly requirement, surplus, and gap.
- Risk questions identify top category pressure, low-balance risk, and spending imbalance.
- General questions summarize the current financial snapshot.

The LLM receives only a compact context object with calculated facts and is instructed to explain those facts, not invent new numbers.

## Fallback Strategy

WealthLens is designed to keep working during local development:

- If `ANTHROPIC_API_KEY` is missing, `/rag/answer` returns a configured fallback message; deterministic analytics keep answering scoring/forecast/insight requests.
- If `GEMINI_API_KEY` / `GOOGLE_API_KEY` is missing, or the Gemini call fails, the weekly report returns without the LLM narrative (source `python-analytics-v1`); its deterministic cards, insights, and forecast are unchanged.
- If the pgvector corpus is empty, `searchDocs` returns no hits and the model answers from personal-data tools only (no `[n]` citations).
- If the AI service is offline, the backend uses TypeScript analytics fallbacks.
- If the backend fails for a signed-in user, the frontend shows an error page (`app/error.tsx`), never demo figures. Demo fallbacks apply only to signed-out visitors or when `NEXT_PUBLIC_API_BASE_URL` is unset.
- If Plaid is not configured, the UI shows setup status instead of failing silently.
- Demo mode is public and does not require Clerk or Plaid.

## Deployment Shape

Recommended MVP deployment:

- Frontend: Vercel
- PostgreSQL: Neon
- Redis: Upstash or optional off for MVP
- Backend API: Render, Railway, Fly.io, or a container host
- AI service: Render, Railway, Fly.io, or a container host
- Auth: Clerk
- Financial data: Plaid sandbox first, production later

See `DEPLOYMENT.md` for the deployment checklist.
