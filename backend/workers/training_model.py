"""Single speaker RVC v2 training using rvc-python's 40 kHz NSF synthesizer."""
from __future__ import annotations

import shutil
from pathlib import Path

import faiss
import librosa
import torch
from torch.nn import functional as F
from rvc_python.lib.infer_pack.commons import slice_segments
from rvc_python.lib.infer_pack.models import MultiPeriodDiscriminatorV2, SynthesizerTrnMs768NSFsid

if __package__:
    from .training_data import FEATURES, HOP, RATE, SEGMENT, collate, pretrained
else:
    from training_data import FEATURES, HOP, RATE, SEGMENT, collate, pretrained


FFT = 2048
# Positional configuration read by RVCInference and the real-time loader.
CONFIG = [
    FFT // 2 + 1, SEGMENT, 192, 192, 768, 2, 6, 3, 0, "1", [3, 7, 11],
    [[1, 3, 5], [1, 3, 5], [1, 3, 5]], [10, 10, 2, 2], 512, [16, 16, 4, 4], 109, 256, RATE,
]


def validate_checkpoint(voice: Path, index: Path, job_id: str, epoch: int) -> None:
    checkpoint = torch.load(voice, map_location="cpu", weights_only=True)
    if checkpoint["training_job_id"] != job_id or checkpoint["epoch"] != epoch or checkpoint["config"] != CONFIG:
        raise ValueError("检查点与所选训练任务或轮次不匹配")
    model = SynthesizerTrnMs768NSFsid(*CONFIG, is_half=False)
    del model.enc_q
    model.load_state_dict(checkpoint["weight"], strict=True)
    with index.open("rb") as stream:
        catalog = faiss.read_index(faiss.PyCallbackIOReader(stream.read))
    if catalog.d != FEATURES or catalog.ntotal < 8:
        raise ValueError("训练索引缺少可用于 RVC v2 检索的特征")


class Trainer:
    def __init__(self, device: torch.device, request: dict, work: Path):
        self.device = device
        self.generator = SynthesizerTrnMs768NSFsid(*CONFIG, is_half=False).to(device)
        self.discriminator = MultiPeriodDiscriminatorV2().to(device)
        self.window = torch.hann_window(FFT, device=device)
        self.mel = torch.from_numpy(librosa.filters.mel(sr=RATE, n_fft=FFT, n_mels=125)).to(device)
        optim = dict(lr=request["learning_rate"], betas=(0.8, 0.99), eps=1e-9)
        self.optim_g = torch.optim.AdamW(self.generator.parameters(), **optim)
        self.optim_d = torch.optim.AdamW(self.discriminator.parameters(), **optim)
        self.epoch = 0
        self.losses = []
        if request.get("resume_path"):
            self._restore(request)
        else:
            directory = Path(request["pretrained_dir"])
            for model, filename in [(self.generator, "f0G40k.pth"), (self.discriminator, "f0D40k.pth")]:
                path = pretrained(directory, filename, work)
                model.load_state_dict(torch.load(path, map_location="cpu", weights_only=True)["model"])

    def _restore(self, request: dict) -> None:
        state = torch.load(request["resume_path"], map_location="cpu", weights_only=True)
        if (state["job_id"], state["epoch"], state["clip_ids"]) != (
            request["resume_job_id"], request["resume_epoch"], request["clip_ids"],
        ):
            raise ValueError("续训检查点与原始任务、轮次或素材不一致")
        self.generator.load_state_dict(state["generator"])
        self.discriminator.load_state_dict(state["discriminator"])
        self.optim_g.load_state_dict(state["optim_g"])
        self.optim_d.load_state_dict(state["optim_d"])
        for optimizer in (self.optim_g, self.optim_d):
            for group in optimizer.param_groups:
                group["lr"] = request["learning_rate"]
        torch.set_rng_state(state["rng"])
        if self.device.type == "cuda" and state["cuda_rng"] is not None:
            torch.cuda.set_rng_state(state["cuda_rng"], self.device)
        self.epoch, self.losses = state["epoch"], state["losses"]

    def save(self, request: dict, root: Path) -> None:
        # A full pair of v2 networks, AdamW state and inference weights occupy 1.35 GB.
        if shutil.disk_usage(root).free < 1_400_000_000:
            raise OSError("保存 RVC 检查点需要约 1.4 GB 空间，请释放空间后从已保存轮次续训")
        # A directory rename publishes the resumable state and inference file together.
        folder = root / f".saving-{self.epoch}"
        folder.mkdir()
        try:
            state = {
                "job_id": request["job_id"], "epoch": self.epoch, "losses": self.losses,
                "clip_ids": request["clip_ids"], "generator": self.generator.state_dict(),
                "discriminator": self.discriminator.state_dict(), "optim_g": self.optim_g.state_dict(),
                "optim_d": self.optim_d.state_dict(), "rng": torch.get_rng_state(),
                "cuda_rng": torch.cuda.get_rng_state(self.device) if self.device.type == "cuda" else None,
            }
            torch.save(state, folder / "state.pt")
            weights = {
                key: value.detach().cpu().half() for key, value in state["generator"].items()
                if not key.startswith("enc_q.")
            }
            if not all(value.isfinite().all() for value in weights.values()):
                raise ValueError("检查点权重异常，请降低学习率")
            torch.save({
                "weight": weights, "config": CONFIG, "sr": "40k", "f0": 1, "version": "v2",
                "info": f"RVC v2, epoch {self.epoch}", "epoch": self.epoch,
                "training_job_id": request["job_id"], "prepare_job_id": request["prepare_job_id"],
            }, folder / "voice.pth")
            folder.rename(root / str(self.epoch))
        except BaseException:
            shutil.rmtree(folder, ignore_errors=True)
            raise

    def spectrum(self, wave: torch.Tensor) -> torch.Tensor:
        pad = (FFT - HOP) // 2
        padded = F.pad(wave, (pad, pad), mode="reflect")
        return torch.stft(padded, FFT, HOP, window=self.window, center=False, return_complex=True).abs()

    def log_mel(self, wave: torch.Tensor) -> torch.Tensor:
        return torch.log((self.mel @ self.spectrum(wave.squeeze(1))).clamp_min(1e-5))

    def train_batch(self, paths: list[Path]) -> float:
        wave, features, coarse, pitch, lengths = collate(paths, self.device)
        speaker = torch.zeros_like(lengths)
        self.optim_g.zero_grad(set_to_none=True)
        fake, offsets, _, mask, latent = self.generator(
            features, lengths, coarse, pitch, self.spectrum(wave), lengths, speaker,
        )
        real = slice_segments(wave.unsqueeze(1), offsets * HOP, SEGMENT * HOP)
        self.discriminator.requires_grad_(True)
        self.optim_d.zero_grad(set_to_none=True)
        positive, negative, _, _ = self.discriminator(real, fake.detach())
        critic_loss = sum((1 - pos).square().mean() + neg.square().mean() for pos, neg in zip(positive, negative))
        critic_loss.backward()
        torch.nn.utils.clip_grad_norm_(self.discriminator.parameters(), 100, error_if_nonfinite=True)
        self.optim_d.step()

        self.discriminator.requires_grad_(False)
        _, scores, targets, predictions = self.discriminator(real, fake)
        adversarial = sum((1 - score).square().mean() for score in scores)
        matching = sum(
            F.l1_loss(prediction, target)
            for real_maps, fake_maps in zip(targets, predictions)
            for target, prediction in zip(real_maps, fake_maps)
        )
        mel = F.l1_loss(self.log_mel(fake), self.log_mel(real))
        _, z_p, m_p, logs_p, _, logs_q = latent
        divergence = logs_p - logs_q - 0.5 + 0.5 * (z_p - m_p).square() * torch.exp(-2 * logs_p)
        kl = (divergence * mask).sum() / mask.sum().clamp_min(1)
        loss = adversarial + 2 * matching + 45 * mel + kl
        loss.backward()
        torch.nn.utils.clip_grad_norm_(self.generator.parameters(), 100, error_if_nonfinite=True)
        self.optim_g.step()
        return float(loss.detach())
