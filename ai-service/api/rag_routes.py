from fastapi import APIRouter, Header, HTTPException

from api.auth import ADVISOR_AUDIENCE, verify_backend_token
from rag.answer import answer_question
from schemas.rag import RagRequest, RagResponse

router = APIRouter()


@router.post("/rag/answer", response_model=RagResponse)
def rag_answer(req: RagRequest, x_tool_jwt: str = Header(default="")) -> RagResponse:
    user_id = verify_backend_token(x_tool_jwt, ADVISOR_AUDIENCE)
    if user_id != req.toolContext.userId:
        raise HTTPException(status_code=403, detail="userId mismatch")
    return answer_question(req, tool_jwt=x_tool_jwt)
