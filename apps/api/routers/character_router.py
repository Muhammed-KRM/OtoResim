"""OtoResim /api/vision/character-pose ve /api/vision/crop-stitch karakter kavrama uclari."""

from __future__ import annotations

from typing import Any

from api.core.exceptions import ValidationError
from api.core.observability import get_correlation_id
from api.db.log_repository import LogRepository
from api.providers.antigravity_proxy import AntigravityProxyClient
from api.routers.vision_router import _decode_b64_image, _encode_rgba_b64
from api.vision.crop_stitch import extract_character_pose_from_sketch, stitch_hand_grip
from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field

router = APIRouter(prefix="/api/vision", tags=["character"])


def get_log_repository() -> LogRepository:
    """LogRepository bagimliligi (testlerde override edilebilir)."""
    return LogRepository()


def get_proxy_client(
    log_repo: LogRepository = Depends(get_log_repository),
) -> AntigravityProxyClient:
    """AntigravityProxyClient bagimliligi (testlerde override edilebilir)."""
    return AntigravityProxyClient(log_repo=log_repo)


class CharacterPoseRequest(BaseModel):
    """Renkli karakter iskelet eskizinden poz cikarma istegi semasi."""

    model_config = ConfigDict(populate_by_name=True)

    projectId: str = Field(..., min_length=1, max_length=128)
    sketchPngB64: str = Field(..., min_length=1)


class CharacterPoseResponse(BaseModel):
    """Karakter poz iskeleti acilari ve aciklama istemi yanit semasi."""

    rightArm: dict[str, Any] | None = None
    leftArm: dict[str, Any] | None = None
    propAxis: dict[str, Any] | None = None
    rightArmAngleDeg: float | None = None
    leftArmAngleDeg: float | None = None
    propAngleDeg: float | None = None
    bboxes: dict[str, list[int] | None]
    poseDescription: str
    correlationId: str


class CropStitchRequest(BaseModel):
    """1.6x baglam crop-and-stitch el kavrama ve ust parmak maskesi istegi semasi."""

    model_config = ConfigDict(populate_by_name=True)

    projectId: str = Field(..., min_length=1, max_length=128)
    targetLayerId: str | None = Field(default=None, max_length=128)
    propLayerId: str | None = Field(default=None, max_length=128)
    characterPngB64: str = Field(..., min_length=1)
    propPngB64: str = Field(..., min_length=1)
    handBbox: list[int] = Field(..., min_length=4, max_length=4)
    prompt: str | None = Field(default=None, max_length=500)
    featherPx: int = Field(default=12, ge=0, le=128)
    useAi: bool = True


class CropStitchResponse(BaseModel):
    """El kavrama crop-stitch ve bagimsiz ust parmak overlay yanit semasi."""

    stitchedCharacterPngB64: str
    upperFingerMaskPngB64: str
    cropBox: list[int]
    outsideMaxDiff: int
    modelUsed: str
    targetLayerId: str | None = None
    propLayerId: str | None = None
    correlationId: str


def _serialize_part(part: dict[str, Any] | None) -> dict[str, Any] | None:
    if part is None:
        return None
    bbox = part.get("bbox")
    return {
        "label": part.get("label"),
        "semanticRole": part.get("semantic_role"),
        "colorHex": part.get("color_hex"),
        "bbox": [int(v) for v in bbox] if bbox is not None else None,
        "areaPx": int(part.get("area_px", 0)),
        "angleDeg": part.get("angle_deg"),
    }


@router.post("/character-pose", response_model=CharacterPoseResponse)
async def extract_character_pose_endpoint(
    payload: CharacterPoseRequest,
) -> CharacterPoseResponse:
    """Renkli eskizden sag/sol kol ve prop yon acilari ile poz aciklamasini cikarir."""
    sketch_rgba = _decode_b64_image(payload.sketchPngB64, mode="RGBA")
    try:
        pose = extract_character_pose_from_sketch(sketch_rgba)
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc

    raw_bboxes = pose.get("bboxes", {})
    bboxes_out = {
        key: ([int(v) for v in val] if val is not None else None) for key, val in raw_bboxes.items()
    }
    return CharacterPoseResponse(
        rightArm=_serialize_part(pose.get("right_arm")),
        leftArm=_serialize_part(pose.get("left_arm")),
        propAxis=_serialize_part(pose.get("prop_axis")),
        rightArmAngleDeg=pose.get("right_arm_angle_deg"),
        leftArmAngleDeg=pose.get("left_arm_angle_deg"),
        propAngleDeg=pose.get("prop_angle_deg"),
        bboxes=bboxes_out,
        poseDescription=str(pose["pose_description"]),
        correlationId=get_correlation_id(),
    )


@router.post("/crop-stitch", response_model=CropStitchResponse)
async def crop_stitch_endpoint(
    payload: CropStitchRequest,
    proxy_client: AntigravityProxyClient = Depends(get_proxy_client),
) -> CropStitchResponse:
    """1.6x el baglaminda el-prop kavrama dikisi uygular ve ust parmak maskesi dondurur."""
    character_rgba = _decode_b64_image(payload.characterPngB64, mode="RGBA")
    prop_rgba = _decode_b64_image(payload.propPngB64, mode="RGBA")

    if character_rgba.shape != prop_rgba.shape:
        raise ValidationError(
            "characterPngB64 ve propPngB64 gorselleri ayni piksel boyutlarinda olmalidir."
        )

    bx, by, bw, bh = (int(v) for v in payload.handBbox)
    if bw <= 0 or bh <= 0:
        raise ValidationError("handBbox genislik ve yuksekligi sifirdan buyuk olmalidir.")

    prompt_hint = (payload.prompt or "").strip() or "Curl fingers naturally over the hilt"
    try:
        result = await stitch_hand_grip(
            character_rgba=character_rgba,
            prop_rgba=prop_rgba,
            hand_bbox=(bx, by, bw, bh),
            prompt_hint=prompt_hint,
            proxy_client=proxy_client if payload.useAi else None,
            feather_px=payload.featherPx,
        )
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc

    cx, cy, cw, ch = result["crop_box"]
    return CropStitchResponse(
        stitchedCharacterPngB64=_encode_rgba_b64(result["stitched_character_rgba"]),
        upperFingerMaskPngB64=_encode_rgba_b64(result["upper_finger_mask_rgba"]),
        cropBox=[int(cx), int(cy), int(cw), int(ch)],
        outsideMaxDiff=int(result["outside_max_diff"]),
        modelUsed=str(result["model_used"]),
        targetLayerId=payload.targetLayerId,
        propLayerId=payload.propLayerId,
        correlationId=get_correlation_id(),
    )
