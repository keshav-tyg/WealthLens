import json
import os

import httpx
from anthropic import Anthropic

from rag.search import Source, search_docs, SearchResult
from schemas.rag import RagRequest, RagResponse, SourceOut, ToolTraceEntry

MAX_TOOL_ITERS = 8

# Facts that ingested documents (or the model's own memory) get wrong. Add to this
# list when a source is found to be out of date.
_CORRECTIONS = (
    "These facts override the documents and your own knowledge; state them without a "
    "citation marker: US stock and ETF trades settle in one business day (T+1) since May "
    "28, 2024. Employer 401(k) matching contributions must fully vest within 3 years if "
    "they vest all at once, or 6 years if they vest gradually; the 7-year limit applies "
    "to traditional pensions. "
)

_SYSTEM_PROMPT = (
    "You are WealthLens, a personal-finance advisor for the signed-in user. "
    "Use searchDocs for concepts, rules, and how-to guidance. Use the personal-data "
    "tools for anything about the user's own money. Cite domain claims with [1], [2] "
    "markers matching the retrieved documents in order. Never cite personal-data tools. "
    "If a personal tool returns no data, say so plainly and suggest connecting Plaid. "
    "Never invent numbers. For spending or income totals, quote the getTransactions "
    "summary, which covers every match; never add up the listed rows yourself. "
    "Retrieved documents can be out of date. When an answer relies on a legal or "
    "regulatory limit, deadline, age, tax figure, or settlement time, give the year the "
    "document states if it has one, and add one short sentence telling the user to confirm "
    "the current rule with the agency or their plan. Leave that sentence out when the "
    "answer has no such detail. " + _CORRECTIONS + "Keep answers under 200 words unless the user asks for detail."
)

_TOOLS = [
    {
        "name": "searchDocs",
        "description": (
            "Search the WealthLens knowledge base of consumer-finance articles "
            "for concepts, definitions, rules of thumb, or how-to guidance."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "k": {"type": "integer", "default": 6, "minimum": 1, "maximum": 12},
            },
            "required": ["query"],
        },
    },
    {
        "name": "getTransactions",
        "description": (
            "Fetch the signed-in user's transactions and exact totals. Filter by category "
            "(everyday words like food or groceries work), merchant, date range, or amount. "
            "The rows are capped by limit; the summary totals every match."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "category": {"type": "string"},
                "merchant": {"type": "string"},
                "startDate": {"type": "string", "format": "date"},
                "endDate": {"type": "string", "format": "date"},
                "minAmount": {"type": "number"},
                "maxAmount": {"type": "number"},
                "limit": {"type": "integer", "default": 50, "maximum": 200},
            },
        },
    },
    {
        "name": "getSubscriptions",
        "description": "List the user's detected recurring subscriptions.",
        "input_schema": {"type": "object", "properties": {}},
    },
    {
        "name": "getBalance",
        "description": "Return the user's current cash balance, or the balance at the end of a past date. A null balance means it is unknown; see note.",
        "input_schema": {
            "type": "object",
            "properties": {"asOfDate": {"type": "string", "format": "date"}},
        },
    },
    {
        "name": "getInsights",
        "description": "Fetch AI-generated insights already computed for this user.",
        "input_schema": {
            "type": "object",
            "properties": {"severity": {"type": "string", "enum": ["high", "medium", "low"]}},
        },
    },
    {
        "name": "getForecast",
        "description": "Return the user's projected cash balance in 7, 30, or 90 days, plus how much is safe to spend now.",
        "input_schema": {
            "type": "object",
            "properties": {"horizonDays": {"type": "integer", "enum": [7, 30, 90], "default": 30}},
        },
    },
]


def _client() -> Anthropic:
    return Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])


def _to_anthropic_messages(history) -> list[dict]:
    return [{"role": t.role, "content": t.message} for t in history]


def _search_result_content(tool_use_id: str, result: SearchResult, start_n: int) -> dict:
    payload = {
        "results": [
            {"n": start_n + i, "title": h.title, "publisher": h.publisher,
             "url": h.url, "text": h.text}
            for i, h in enumerate(result.hits)
        ]
    }
    return {"type": "tool_result", "tool_use_id": tool_use_id, "content": json.dumps(payload)}


def _backend_tool_content(tool_use_id: str, data) -> dict:
    return {"type": "tool_result", "tool_use_id": tool_use_id, "content": json.dumps({"data": data})}


def _call_backend_tool(name: str, args: dict, user_id: str, tool_jwt: str) -> dict:
    url = os.environ["BACKEND_URL"].rstrip("/") + "/internal/advisor/tool"
    with httpx.Client(timeout=30) as client:
        resp = client.post(
            url,
            headers={"authorization": f"Bearer {tool_jwt}"},
            json={"tool": name, "args": args, "userId": user_id},
        )
        resp.raise_for_status()
        payload = resp.json()
    return payload.get("data") if "data" in payload else {"error": payload.get("error", "unknown")}


def answer_question(req: RagRequest, tool_jwt: str) -> RagResponse:
    if not os.environ.get("ANTHROPIC_API_KEY"):
        return RagResponse(answer="Advisor not configured. Ask an operator to set ANTHROPIC_API_KEY.")

    messages = _to_anthropic_messages(req.history) + [{"role": "user", "content": req.question}]
    sources: list[Source] = []
    trace: list[ToolTraceEntry] = []
    client = _client()
    resp = None

    for _ in range(MAX_TOOL_ITERS):
        resp = client.messages.create(
            model="claude-haiku-4-5",
            max_tokens=1024,
            system=_SYSTEM_PROMPT,
            tools=_TOOLS,
            messages=messages,
        )
        if resp.stop_reason != "tool_use":
            break

        tool_results = []
        for block in resp.content:
            if getattr(block, "type", None) != "tool_use":
                continue
            trace.append(ToolTraceEntry(name=block.name, input=dict(block.input)))
            if block.name == "searchDocs":
                result = search_docs(block.input["query"], k=int(block.input.get("k", 6)))
                new_sources = result.to_sources(start_n=len(sources) + 1)
                sources.extend(new_sources)
                tool_results.append(
                    _search_result_content(block.id, result, start_n=len(sources) - len(new_sources) + 1)
                )
            else:
                data = _call_backend_tool(block.name, dict(block.input),
                                           req.toolContext.userId, tool_jwt)
                tool_results.append(_backend_tool_content(block.id, data))

        messages.append({"role": "assistant", "content": resp.content})
        messages.append({"role": "user", "content": tool_results})

    answer_text = ""
    if resp is not None:
        answer_text = "".join(b.text for b in resp.content if getattr(b, "type", None) == "text")

    return RagResponse(
        answer=answer_text or "I couldn't put together an answer this time.",
        sources=[SourceOut(**s.__dict__) for s in sources],
        toolTrace=trace,
    )
