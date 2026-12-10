"""SAM 2.1 Hiera Small ONNX istemli segmentasyon motoru (kutu + pozitif/negatif nokta)."""

from __future__ import annotations

import logging
import os
import threading
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from api.config import get_settings

logger = logging.getLogger(__name__)

SAM2_ENCODER_FILENAME = "sam2.1_hiera_small_encoder.onnx"
SAM2_DECODER_FILENAME = "sam2.1_hiera_small_decoder.onnx"

SAM2_ENCODER_URL = (
    "https://huggingface.co/mabote-itumeleng/ONNX-SAM2-Segment-Anything/"
    f"resolve/main/{SAM2_ENCODER_FILENAME}"
)
SAM2_DECODER_URL = (
    "https://huggingface.co/mabote-itumeleng/ONNX-SAM2-Segment-Anything/"
    f"resolve/main/{SAM2_DECODER_FILENAME}"
)

_IMAGE_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
_IMAGE_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)

_DOWNLOAD_LOCK = threading.Lock()
_SINGLETON_LOCK = threading.Lock()
_SINGLETON_SEGMENTER: Sam2OnnxSegmenter | None = None


@dataclass
class Sam2EncodedImage:
    """Encoder ciktisini ve goruntu boyut bilgilerini saklar."""

    orig_height: int
    orig_width: int
    enc_height: int
    enc_width: int
    high_res_feats_0: np.ndarray
    high_res_feats_1: np.ndarray
    image_embed: np.ndarray


def resolve_sam2_models_dir(models_dir: Path | None = None) -> Path:
    """Repo ici data/models/sam2 dizinini goreceli olarak cozer."""
    if models_dir is not None:
        return models_dir
    env_override = os.environ.get("OTORESIM_SAM2_DIR", "").strip()
    if env_override:
        return Path(env_override)
    settings = get_settings()
    if settings.data_dir != "./data":
        return settings.resolved_data_dir / "models" / "sam2"
    repo_root = Path(__file__).resolve().parents[3]
    return repo_root / "data" / "models" / "sam2"


def _download_file(url: str, target_path: Path, min_bytes: int = 1_000_000) -> bool:
    if target_path.exists() and target_path.stat().st_size >= min_bytes:
        return True
    target_path.parent.mkdir(parents=True, exist_ok=True)
    part_path = target_path.with_suffix(target_path.suffix + ".part")
    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "OtoResim-Studio/1.0"},
        )
        with urllib.request.urlopen(req, timeout=120) as resp, part_path.open("wb") as fp:
            while True:
                chunk = resp.read(1024 * 512)
                if not chunk:
                    break
                fp.write(chunk)
        if not part_path.exists() or part_path.stat().st_size < min_bytes:
            part_path.unlink(missing_ok=True)
            return False
        part_path.replace(target_path)
        return True
    except (urllib.error.URLError, OSError, TimeoutError, ValueError) as exc:
        logger.warning("SAM2 model indirilemedi (%s): %s", target_path.name, exc)
        part_path.unlink(missing_ok=True)
        return False


def ensure_sam2_onnx_models(
    models_dir: Path | None = None,
    *,
    allow_download: bool = True,
) -> tuple[Path, Path] | None:
    """SAM 2.1 Hiera Small ONNX encoder/decoder agirliklarini dogrular veya indirir."""
    resolved = resolve_sam2_models_dir(models_dir)
    enc_path = resolved / SAM2_ENCODER_FILENAME
    dec_path = resolved / SAM2_DECODER_FILENAME

    if (
        enc_path.exists()
        and enc_path.stat().st_size >= 1_000_000
        and dec_path.exists()
        and dec_path.stat().st_size >= 1_000_000
    ):
        return (enc_path, dec_path)

    if not allow_download:
        return None

    with _DOWNLOAD_LOCK:
        ok_enc = _download_file(SAM2_ENCODER_URL, enc_path)
        ok_dec = _download_file(SAM2_DECODER_URL, dec_path) if ok_enc else False
        if ok_enc and ok_dec:
            return (enc_path, dec_path)
    return None


def fallback_box_grabcut_mask(
    rgb: np.ndarray,
    fg_mask: np.ndarray,
    box_xyxy: tuple[int, int, int, int] | None,
    positive_points_xy: list[tuple[float, float]] | None = None,
    negative_points_xy: list[tuple[float, float]] | None = None,
) -> np.ndarray:
    """ONNX yokken kutu + nokta tohumlu OpenCV GrabCut/baglanti geri donus maskesi."""
    img_h, img_w = rgb.shape[:2]
    if box_xyxy is None:
        return fg_mask.copy()

    x1, y1, x2, y2 = box_xyxy
    x1 = max(0, min(img_w - 1, int(x1)))
    y1 = max(0, min(img_h - 1, int(y1)))
    x2 = max(x1 + 1, min(img_w, int(x2)))
    y2 = max(y1 + 1, min(img_h, int(y2)))

    box_mask = np.zeros((img_h, img_w), dtype=bool)
    box_mask[y1:y2, x1:x2] = True
    cand_fg = fg_mask & box_mask
    if int(np.sum(cand_fg)) < 8:
        return cand_fg

    bw = x2 - x1
    bh = y2 - y1
    if bw >= 12 and bh >= 12 and int(np.sum(cand_fg)) >= 24:
        try:
            gc_mask = np.where(box_mask, cv2.GC_PR_BGD, cv2.GC_BGD).astype(np.uint8)
            gc_mask[cand_fg] = cv2.GC_PR_FGD
            for px, py in positive_points_xy or []:
                ix = max(0, min(img_w - 1, int(round(px))))
                iy = max(0, min(img_h - 1, int(round(py))))
                cv2.circle(gc_mask, (ix, iy), 3, int(cv2.GC_FGD), -1)
            for nx, ny in negative_points_xy or []:
                ix = max(0, min(img_w - 1, int(round(nx))))
                iy = max(0, min(img_h - 1, int(round(ny))))
                cv2.circle(gc_mask, (ix, iy), 3, int(cv2.GC_BGD), -1)

            if np.any(gc_mask == cv2.GC_FGD) and np.any(gc_mask == cv2.GC_BGD):
                bgd_model = np.zeros((1, 65), np.float64)
                fgd_model = np.zeros((1, 65), np.float64)
                cv2.grabCut(rgb, gc_mask, None, bgd_model, fgd_model, 2, cv2.GC_INIT_WITH_MASK)
                res = ((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD)) & fg_mask
                if int(np.sum(res)) >= 8:
                    return res
        except cv2.error:
            pass

    return cand_fg


class Sam2OnnxSegmenter:
    """SAM 2.1 Hiera Small ONNX oturumlarini yoneten hafif segmenter."""

    def __init__(
        self,
        models_dir: Path | None = None,
        *,
        allow_download: bool = True,
    ) -> None:
        self._models_dir = models_dir
        self._allow_download = allow_download
        self._encoder_sess: Any = None
        self._decoder_sess: Any = None
        self._enc_input_name: str = "image"
        self._enc_output_names: list[str] = []
        self._dec_input_names: list[str] = []
        self._dec_output_names: list[str] = []
        self._enc_height: int = 1024
        self._enc_width: int = 1024
        self._orig_size_dtype: Any = np.int32
        self._init_attempted: bool = False
        self._lock = threading.Lock()

    def is_available(self) -> bool:
        """ONNX runtime ve model dosyalarinin yuklenebilir olup olmadigini dondurur."""
        return self._ensure_sessions()

    def _ensure_sessions(self) -> bool:
        if self._encoder_sess is not None and self._decoder_sess is not None:
            return True
        if self._init_attempted:
            return False

        with self._lock:
            if self._encoder_sess is not None and self._decoder_sess is not None:
                return True
            if self._init_attempted:
                return False
            self._init_attempted = True

            try:
                import onnxruntime as ort
            except ImportError as exc:
                logger.warning("onnxruntime yuklu degil, GrabCut geri donusu aktif: %s", exc)
                return False

            pair = ensure_sam2_onnx_models(
                self._models_dir,
                allow_download=self._allow_download,
            )
            if pair is None:
                return False

            enc_path, dec_path = pair
            providers = ["CPUExecutionProvider"]
            sess_opts = ort.SessionOptions()
            sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
            sess_opts.log_severity_level = 3

            enc_sess = ort.InferenceSession(
                str(enc_path), sess_options=sess_opts, providers=providers
            )
            dec_sess = ort.InferenceSession(
                str(dec_path), sess_options=sess_opts, providers=providers
            )

            enc_inputs = enc_sess.get_inputs()
            self._enc_input_name = enc_inputs[0].name
            in_shape = enc_inputs[0].shape
            if (
                len(in_shape) >= 4
                and isinstance(in_shape[2], int)
                and isinstance(in_shape[3], int)
            ):
                self._enc_height = int(in_shape[2])
                self._enc_width = int(in_shape[3])
            self._enc_output_names = [o.name for o in enc_sess.get_outputs()]

            dec_inputs = dec_sess.get_inputs()
            self._dec_input_names = [i.name for i in dec_inputs]
            if len(dec_inputs) >= 8 and "int64" in str(dec_inputs[7].type).lower():
                self._orig_size_dtype = np.int64
            else:
                self._orig_size_dtype = np.int32
            self._dec_output_names = [o.name for o in dec_sess.get_outputs()]

            self._encoder_sess = enc_sess
            self._decoder_sess = dec_sess
            return True

    def encode_rgb(self, rgb: np.ndarray) -> Sam2EncodedImage | None:
        """RGB goruntuyu tek seferde SAM 2.1 embedding tensörlerine cevirir."""
        if rgb.ndim != 3 or rgb.shape[2] != 3:
            return None
        if not self._ensure_sessions():
            return None

        orig_h, orig_w = rgb.shape[:2]
        resized = cv2.resize(
            rgb,
            (self._enc_width, self._enc_height),
            interpolation=cv2.INTER_LINEAR,
        )
        norm = ((resized.astype(np.float32) / 255.0) - _IMAGE_MEAN) / _IMAGE_STD
        tensor = norm.transpose(2, 0, 1)[np.newaxis, :, :, :].astype(np.float32)

        outputs = self._encoder_sess.run(
            self._enc_output_names,
            {self._enc_input_name: tensor},
        )
        return Sam2EncodedImage(
            orig_height=orig_h,
            orig_width=orig_w,
            enc_height=self._enc_height,
            enc_width=self._enc_width,
            high_res_feats_0=outputs[0],
            high_res_feats_1=outputs[1],
            image_embed=outputs[2],
        )

    def predict_mask(
        self,
        encoded: Sam2EncodedImage,
        *,
        box_xyxy: tuple[int, int, int, int] | None = None,
        positive_points_xy: list[tuple[float, float]] | None = None,
        negative_points_xy: list[tuple[float, float]] | None = None,
        mask_threshold: float = 0.0,
    ) -> tuple[np.ndarray, float]:
        """Kutu + pozitif/negatif nokta istemiyle tek obje piksel maskesi dondurur."""
        logits, score = self.predict_logits(
            encoded,
            box_xyxy=box_xyxy,
            positive_points_xy=positive_points_xy,
            negative_points_xy=negative_points_xy,
        )
        return (logits > mask_threshold), score

    def predict_logits(
        self,
        encoded: Sam2EncodedImage,
        *,
        box_xyxy: tuple[int, int, int, int] | None = None,
        positive_points_xy: list[tuple[float, float]] | None = None,
        negative_points_xy: list[tuple[float, float]] | None = None,
        prev_logits: np.ndarray | None = None,
    ) -> tuple[np.ndarray, float]:
        """Piksel basina SAM guven skoru (logit) dondurur; onceki maskeyle iyilestirir."""
        if self._decoder_sess is None:
            empty = np.full((encoded.orig_height, encoded.orig_width), -20.0, dtype=np.float32)
            return empty, 0.0

        coords_list: list[list[float]] = []
        labels_list: list[float] = []

        for px, py in positive_points_xy or []:
            coords_list.append([float(px), float(py)])
            labels_list.append(1.0)
        for nx, ny in negative_points_xy or []:
            coords_list.append([float(nx), float(ny)])
            labels_list.append(0.0)
        if box_xyxy is not None:
            x1, y1, x2, y2 = box_xyxy
            coords_list.append([float(x1), float(y1)])
            labels_list.append(2.0)
            coords_list.append([float(x2), float(y2)])
            labels_list.append(3.0)

        if not coords_list:
            empty = np.full((encoded.orig_height, encoded.orig_width), -20.0, dtype=np.float32)
            return empty, 0.0

        point_coords = np.array(coords_list, dtype=np.float32)[np.newaxis, :, :]
        point_coords[..., 0] = (
            point_coords[..., 0] / max(1.0, float(encoded.orig_width)) * float(encoded.enc_width)
        )
        point_coords[..., 1] = (
            point_coords[..., 1] / max(1.0, float(encoded.orig_height)) * float(encoded.enc_height)
        )
        point_labels = np.array(labels_list, dtype=np.float32)[np.newaxis, :]

        low_h, low_w = encoded.enc_height // 4, encoded.enc_width // 4
        mask_input = np.zeros((1, 1, low_h, low_w), dtype=np.float32)
        has_mask_input = np.array([0], dtype=np.float32)
        if prev_logits is not None and prev_logits.ndim == 2:
            # SAM'in iteratif iyilestirmesi: onceki maske dusuk cozunurlukte geri verilir
            low = cv2.resize(
                np.clip(prev_logits.astype(np.float32), -20.0, 20.0),
                (low_w, low_h),
                interpolation=cv2.INTER_LINEAR,
            )
            mask_input[0, 0] = low
            has_mask_input = np.array([1], dtype=np.float32)
        orig_im_size = np.array(
            [encoded.orig_height, encoded.orig_width],
            dtype=self._orig_size_dtype,
        )

        raw_inputs: list[Any] = [
            encoded.image_embed,
            encoded.high_res_feats_0,
            encoded.high_res_feats_1,
            point_coords,
            point_labels,
            mask_input,
            has_mask_input,
            orig_im_size,
        ]
        feed = {
            self._dec_input_names[i]: raw_inputs[i]
            for i in range(min(len(self._dec_input_names), len(raw_inputs)))
        }
        outputs = self._decoder_sess.run(self._dec_output_names, feed)

        raw_masks = outputs[0]
        raw_scores = np.squeeze(outputs[1])
        if raw_masks.ndim == 4 and raw_masks.shape[1] > 1:
            scores_arr = np.atleast_1d(raw_scores)
            best_idx = int(np.argmax(scores_arr))
            best_score = float(scores_arr[best_idx])
            logits = raw_masks[0, best_idx]
        else:
            best_score = float(np.atleast_1d(raw_scores)[0]) if raw_scores.size else 1.0
            logits = np.squeeze(raw_masks)

        if logits.shape != (encoded.orig_height, encoded.orig_width):
            logits = cv2.resize(
                logits.astype(np.float32),
                (encoded.orig_width, encoded.orig_height),
                interpolation=cv2.INTER_LINEAR,
            )

        return logits.astype(np.float32), best_score


def get_sam2_segmenter(*, allow_download: bool = True) -> Sam2OnnxSegmenter:
    """Paylasilan Sam2OnnxSegmenter tekil ornegini dondurur."""
    global _SINGLETON_SEGMENTER
    if _SINGLETON_SEGMENTER is not None:
        return _SINGLETON_SEGMENTER
    with _SINGLETON_LOCK:
        if _SINGLETON_SEGMENTER is None:
            _SINGLETON_SEGMENTER = Sam2OnnxSegmenter(allow_download=allow_download)
    return _SINGLETON_SEGMENTER
