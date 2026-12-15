from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from app.models import SearchResult, SearchTab

router = APIRouter(prefix="/api/search", tags=["search"])


class ResolveUrlRequest(BaseModel):
    url: str


@router.get("", response_model=list[SearchResult])
async def search_tracks(
    request: Request,
    q: str = Query(..., min_length=1, description="Search query"),
    tab: SearchTab = Query("songs", description="Search tab: songs, youtube, or nicokara"),
    limit: int = Query(12, ge=1, le=50),
) -> list[SearchResult]:
    search_service = request.app.state.search_service
    return await search_service.search(q, tab=tab, limit=limit)


@router.get("/alternatives", response_model=list[SearchResult])
async def search_alternatives(
    request: Request,
    title: str = Query(..., min_length=1),
    artist: str = Query(""),
    limit: int = Query(6, ge=1, le=20),
) -> list[SearchResult]:
    search_service = request.app.state.search_service
    return await search_service.resolve_video_alternatives(title, artist, limit=limit)


@router.post("/resolve-url", response_model=SearchResult)
async def resolve_url(request: Request, body: ResolveUrlRequest) -> SearchResult:
    url = body.url.strip()
    if not url:
        raise HTTPException(status_code=422, detail="url must not be empty")
    search_service = request.app.state.search_service
    try:
        return await search_service.resolve_url(url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to resolve URL: {exc}") from exc
