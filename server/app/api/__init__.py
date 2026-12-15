from app.api.routes_library import router as library_router
from app.api.routes_media import router as media_router
from app.api.routes_room import router as room_router
from app.api.routes_search import router as search_router
from app.api.routes_settings import router as settings_router

__all__ = [
    "library_router",
    "media_router",
    "room_router",
    "search_router",
    "settings_router",
]
