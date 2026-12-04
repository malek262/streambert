import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { STORAGE_KEYS, secureStorage } from "../../utils/storage";
import {
  clearMdblistCache,
  getMdblistKey,
  getMdblistQuota,
  resetMdblistKey,
  setMdblistKey,
  verifyMdblistKey,
} from "../../utils/mdblist";

const MDBLIST_PREFERENCES = "https://mdblist.com/preferences/#api";

/** MDBList API key, quota and cache. */
export default function MdblistSection() {
  const { t } = useTranslation();
  const [key, setKey] = useState("");
  const [status, setStatus] = useState(null); // null | { ok, message }
  const [busy, setBusy] = useState(false);
  const [quota, setQuota] = useState(null);
  const [saved, setSaved] = useState(false);
  const [cacheCleared, setCacheCleared] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMdblistKey().then((value) => {
      if (!cancelled) setKey(value || "");
    });
    getMdblistQuota().then((value) => {
      if (!cancelled) setQuota(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async () => {
    const value = key.trim();
    if (!value) return;
    setBusy(true);
    setStatus(null);
    const result = await verifyMdblistKey(value);
    setBusy(false);
    if (!result.ok) {
      setStatus({ ok: false, message: result.error || t("settings.mdblist.invalid") });
      return;
    }
    await setMdblistKey(value);
    setQuota(result.quota || (await getMdblistQuota()));
    setStatus({
      ok: true,
      message: t("settings.mdblist.valid", { username: result.username || "MDBList" }),
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const remove = async () => {
    await secureStorage.set(STORAGE_KEYS.MDBLIST_API_KEY, "");
    resetMdblistKey();
    setKey("");
    setStatus(null);
    setQuota(await getMdblistQuota());
  };

  const clearCache = async () => {
    await clearMdblistCache();
    setCacheCleared(true);
    setTimeout(() => setCacheCleared(false), 2000);
  };

  const quotaText =
    quota?.known && quota.limit
      ? t("settings.mdblist.quota", {
          remaining: Number(quota.remaining ?? 0).toLocaleString(),
          limit: Number(quota.limit).toLocaleString(),
        })
      : t("settings.mdblist.quotaUnknown");

  return (
    <div style={{ marginBottom: 40 }}>
      <div className="settings-section-title">{t("settings.mdblist.title")}</div>
      <div
        style={{
          fontSize: 13,
          color: "var(--text3)",
          marginBottom: 16,
          lineHeight: 1.6,
          maxWidth: 720,
        }}
      >
        {t("settings.mdblist.description")}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 520 }}>
        <input
          className="apikey-input"
          type="password"
          value={key}
          placeholder={t("settings.mdblist.placeholder")}
          onChange={(event) => setKey(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") save();
          }}
        />

        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <button className="btn btn-primary" onClick={save} disabled={busy || !key.trim()}>
            {busy ? t("settings.mdblist.verifying") : t("settings.mdblist.save")}
          </button>
          <button className="btn btn-ghost" onClick={remove} disabled={!key}>
            {t("settings.mdblist.remove")}
          </button>
          <button className="btn btn-ghost" onClick={clearCache}>
            {t("settings.mdblist.clearCache")}
          </button>
          {saved && (
            <span style={{ fontSize: 13, color: "#48c774" }}>
              {t("settings.mdblist.saved")}
            </span>
          )}
          {cacheCleared && (
            <span style={{ fontSize: 13, color: "#48c774" }}>
              {t("settings.mdblist.cacheCleared")}
            </span>
          )}
        </div>

        {status && (
          <div
            style={{
              fontSize: 13,
              color: status.ok ? "#48c774" : "#ff6b6b",
            }}
          >
            {status.message}
          </div>
        )}

        <div style={{ fontSize: 12, color: "var(--text3)" }}>{quotaText}</div>

        <button
          className="btn btn-ghost"
          style={{ alignSelf: "flex-start", padding: 0, color: "var(--text2)" }}
          onClick={() => window.electron?.openExternal?.(MDBLIST_PREFERENCES)}
        >
          {t("settings.mdblist.getKey")} ↗
        </button>
      </div>
    </div>
  );
}
