"""OtoResim /api/vision/character-pose ve /api/vision/crop-stitch karakter kavrama uclari."""

from __future__ import annotations

import io
import math
from typing import Any

import cv2
import httpx
import numpy as np
from api.core.exceptions import ProviderError, ValidationError
from api.core.observability import get_correlation_id
from api.db.log_repository import LogRepository
from api.providers.antigravity_proxy import AntigravityProxyClient
from api.routers.vision_router import (
    _decode_b64_image,
    _encode_rgba_b64,
    cutout_solid_backdrop_and_refine,
)
from api.vision.alpha_refine import decontaminate_and_refine_alpha
from api.vision.crop_stitch import extract_character_pose_from_sketch, stitch_hand_grip
from fastapi import APIRouter, Depends
from PIL import Image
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


class PoseToCharacterRequest(BaseModel):
    """Renkli poz eskizinden seffaf karakter ve opsiyonel ayrik aksesuar uretim istegi semasi."""

    model_config = ConfigDict(populate_by_name=True)

    projectId: str = Field(..., min_length=1, max_length=128)
    sketchPngB64: str = Field(..., min_length=1)
    characterPrompt: str = Field(..., min_length=1, max_length=1000)
    propPrompt: str | None = Field(default=None, max_length=500)
    useAi: bool = True


class PoseToCharacterResponse(BaseModel):
    """Poz eskizinden uretilen karakter ve ayrik aksesuar yanit semasi."""

    poseDescription: str
    characterPngB64: str
    propPngB64: str | None = None
    rightArmAngleDeg: float | None = None
    leftArmAngleDeg: float | None = None
    propAngleDeg: float | None = None
    modelUsed: str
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


def _deterministic_character_from_pose(
    img_h: int,
    img_w: int,
    pose: dict[str, Any],
) -> np.ndarray:
    """Proxy yoksa veya hata verdiginde poz acilarina uygun temiz seffaf karakter silueti cizer."""
    canvas = np.zeros((img_h, img_w, 4), dtype=np.uint8)
    cx = img_w // 2
    cy = img_h // 2
    unit = max(12, min(img_h, img_w) // 8)

    # Kafa ve govde silueti
    cv2.circle(
        canvas, (cx, max(unit, cy - int(unit * 1.8))), max(6, unit // 2), (226, 174, 138, 255), -1
    )
    torso_top = max(0, cy - int(unit * 1.1))
    torso_bot = min(img_h - 1, cy + int(unit * 1.4))
    cv2.rectangle(
        canvas,
        (max(0, cx - int(unit * 0.75)), torso_top),
        (min(img_w - 1, cx + int(unit * 0.75)), torso_bot),
        (58, 92, 168, 255),
        -1,
    )

    bboxes = pose.get("bboxes") or {}
    for arm_key, shoulder_dx in (("right_arm", -int(unit * 0.7)), ("left_arm", int(unit * 0.7))):
        arm_bbox = bboxes.get(arm_key)
        sx = max(0, min(img_w - 1, cx + shoulder_dx))
        sy = max(0, min(img_h - 1, torso_top + max(4, unit // 4)))
        if arm_bbox and len(arm_bbox) == 4:
            ax, ay, aw, ah = (int(v) for v in arm_bbox)
            ex = max(0, min(img_w - 1, ax + aw // 2))
            ey = max(0, min(img_h - 1, ay + ah // 2))
        else:
            angle_rad = math.radians(35.0 if arm_key == "right_arm" else 145.0)
            ex = max(0, min(img_w - 1, int(round(sx + math.cos(angle_rad) * unit * 1.8))))
            ey = max(0, min(img_h - 1, int(round(sy + math.sin(angle_rad) * unit * 1.8))))
        cv2.line(
            canvas,
            (sx, sy),
            (ex, ey),
            (72, 108, 186, 255),
            thickness=max(4, unit // 3),
            lineType=cv2.LINE_AA,
        )
        cv2.circle(canvas, (ex, ey), max(4, unit // 4), (226, 174, 138, 255), -1)

    return decontaminate_and_refine_alpha(canvas, edge_radius=2)


def _deterministic_prop_from_pose(
    img_h: int,
    img_w: int,
    pose: dict[str, Any],
) -> np.ndarray:
    """Proxy yoksa veya hata verdiginde prop eksenine uygun temiz seffaf aksesuar silueti cizer."""
    canvas = np.zeros((img_h, img_w, 4), dtype=np.uint8)
    bboxes = pose.get("bboxes") or {}
    prop_bbox = bboxes.get("prop_axis")
    prop_angle = pose.get("prop_angle_deg")

    if prop_bbox and len(prop_bbox) == 4:
        px, py, pw, ph = (int(v) for v in prop_bbox)
        cx = px + pw // 2
        cy = py + ph // 2
        length = max(24, int(math.hypot(pw, ph)))
    else:
        cx = img_w // 2 + max(8, img_w // 10)
        cy = img_h // 2
        length = max(28, min(img_h, img_w) // 3)

    angle_rad = math.radians(float(prop_angle) if prop_angle is not None else -45.0)
    dx = math.cos(angle_rad) * (length / 2.0)
    dy = math.sin(angle_rad) * (length / 2.0)
    p1 = (max(0, min(img_w - 1, int(round(cx - dx)))), max(0, min(img_h - 1, int(round(cy - dy)))))
    p2 = (max(0, min(img_w - 1, int(round(cx + dx)))), max(0, min(img_h - 1, int(round(cy + dy)))))

    thickness = max(4, min(img_h, img_w) // 32)
    cv2.line(canvas, p1, p2, (165, 182, 204, 255), thickness=thickness, lineType=cv2.LINE_AA)
    # Kabza / capraz koruma
    perp_x = -math.sin(angle_rad) * (thickness * 2.2)
    perp_y = math.cos(angle_rad) * (thickness * 2.2)
    hilt_x = int(round(cx - dx * 0.45))
    hilt_y = int(round(cy - dy * 0.45))
    h1 = (
        max(0, min(img_w - 1, int(round(hilt_x - perp_x)))),
        max(0, min(img_h - 1, int(round(hilt_y - perp_y)))),
    )
    h2 = (
        max(0, min(img_w - 1, int(round(hilt_x + perp_x)))),
        max(0, min(img_h - 1, int(round(hilt_y + perp_y)))),
    )
    cv2.line(canvas, h1, h2, (212, 165, 58, 255), thickness=max(3, thickness), lineType=cv2.LINE_AA)

    return decontaminate_and_refine_alpha(canvas, edge_radius=2)


async def _generate_cutout_asset(
    proxy_client: AntigravityProxyClient,
    *,
    prompt: str,
    target_hw: tuple[int, int],
    input_images: list[tuple[bytes, str]] | None = None,
) -> tuple[np.ndarray | None, str | None]:
    target_h, target_w = target_hw
    try:
        ai_res = await proxy_client.generate_image(prompt, input_images=input_images)
        refined = cutout_solid_backdrop_and_refine(ai_res.image_bytes, crop_to_alpha=False)
        if refined is None:
            return None, None
        if refined.shape[:2] != (target_h, target_w):
            interp = (
                cv2.INTER_AREA
                if refined.shape[0] > target_h or refined.shape[1] > target_w
                else cv2.INTER_LINEAR
            )
            refined = cv2.resize(refined, (target_w, target_h), interpolation=interp)
        return refined, (ai_res.model_name or "gemini-nano-banana-3")
    except (ProviderError, httpx.HTTPError, ValueError, OSError):
        return None, None


@router.post("/pose-to-character", response_model=PoseToCharacterResponse)
async def pose_to_character_endpoint(
    payload: PoseToCharacterRequest,
    proxy_client: AntigravityProxyClient = Depends(get_proxy_client),
) -> PoseToCharacterResponse:
    """Poz eskizinden seffaf karakter ve istenirse ayrik seffaf aksesuar (prop) uretir."""
    sketch_rgba = _decode_b64_image(payload.sketchPngB64, mode="RGBA")
    img_h, img_w = sketch_rgba.shape[:2]
    try:
        pose = extract_character_pose_from_sketch(sketch_rgba)
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc

    pose_description = str(pose["pose_description"])
    right_arm_deg = pose.get("right_arm_angle_deg")
    left_arm_deg = pose.get("left_arm_angle_deg")
    prop_deg = pose.get("prop_angle_deg")

    char_rgba: np.ndarray | None = None
    model_used = "deterministic-pose-character"

    if payload.useAi and proxy_client is not None:
        buf = io.BytesIO()
        Image.fromarray(sketch_rgba, mode="RGBA").save(buf, format="PNG")
        sketch_bytes = buf.getvalue()
        char_prompt = (
            "Isolated full-body character illustration ONLY, STRICTLY NO TEXT, "
            "NO BACKGROUND SCENE, centered on flat solid #0F172A backdrop. "
            f"Character design: {payload.characterPrompt.strip()}. "
            f"Follow exact pose guidance: {pose_description}."
        )
        char_rgba, ai_model = await _generate_cutout_asset(
            proxy_client,
            prompt=char_prompt,
            target_hw=(img_h, img_w),
            input_images=[(sketch_bytes, "image/png")],
        )
        if ai_model:
            model_used = ai_model

    if char_rgba is None:
        char_rgba = _deterministic_character_from_pose(img_h, img_w, pose)
        model_used = "deterministic-pose-character"

    prop_png_b64: str | None = None
    prop_text = (payload.propPrompt or "").strip()
    if prop_text:
        prop_rgba: np.ndarray | None = None
        if payload.useAi and proxy_client is not None:
            angle_hint = f"{prop_deg:.1f} degrees" if prop_deg is not None else "-45 degrees"
            prop_gen_prompt = (
                f"Isolated handheld prop/accessory illustration ONLY ({prop_text}), "
                "STRICTLY NO CHARACTER, NO HANDS, NO TEXT, centered on flat solid "
                f"#0F172A backdrop. Orient prop axis along {angle_hint}."
            )
            prop_rgba, _prop_model = await _generate_cutout_asset(
                proxy_client,
                prompt=prop_gen_prompt,
                target_hw=(img_h, img_w),
            )
        if prop_rgba is None:
            prop_rgba = _deterministic_prop_from_pose(img_h, img_w, pose)
        prop_png_b64 = _encode_rgba_b64(prop_rgba)

    return PoseToCharacterResponse(
        poseDescription=pose_description,
        characterPngB64=_encode_rgba_b64(char_rgba),
        propPngB64=prop_png_b64,
        rightArmAngleDeg=right_arm_deg,
        leftArmAngleDeg=left_arm_deg,
        propAngleDeg=prop_deg,
        modelUsed=model_used,
        correlationId=get_correlation_id(),
    )
