"""OtoResim standart domain hata sınıfları."""


class OtoResimError(Exception):
    """Tüm kontrollü uygulama hatalarının taban sınıfı."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "OTORESIM_ERROR",
        recovery_action: str = "Islemi tekrar deneyin veya sistem loglarini inceleyin.",
        status_code: int = 500,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.recovery_action = recovery_action
        self.status_code = status_code


class ValidationError(OtoResimError):
    """Geçersiz kullanıcı girdisi veya MIME/şema hatası."""

    def __init__(
        self, message: str, *, recovery_action: str = "Girdi verisini kontrol edin."
    ) -> None:
        super().__init__(
            message,
            code="VALIDATION_ERROR",
            recovery_action=recovery_action,
            status_code=400,
        )


class StorageSecurityError(OtoResimError):
    """Güvenli dosya yolu veya traversal ihlali hatası."""

    def __init__(self, message: str) -> None:
        super().__init__(
            message,
            code="STORAGE_SECURITY_ERROR",
            recovery_action="Yalnizca proje data dizini icindeki guvenli yollari kullanin.",
            status_code=403,
        )


class ProviderError(OtoResimError):
    """Dış veya yerel AI Proxy sağlayıcısı iletişim hatası."""

    def __init__(self, message: str, *, status_code: int = 502) -> None:
        super().__init__(
            message,
            code="PROVIDER_ERROR",
            recovery_action="Antigravity Proxy servisinin (8045) calistigini dogrulayin.",
            status_code=status_code,
        )
