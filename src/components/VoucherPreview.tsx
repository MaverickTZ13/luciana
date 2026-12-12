import { useEffect, useState } from "react";
import {
  FileText,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Download,
  ExternalLink,
  X,
  Image as ImageIcon,
} from "lucide-react";

export function VoucherPreview({
  receiptId,
  file,
  name,
  title = "Voucher del pago",
}: {
  receiptId?: number | null;
  file?: File | null;
  name?: string;
  title?: string;
}) {
  const [blobUrl, setBlobUrl] = useState<string>("");
  const [mime, setMime] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);

  const displayName = file?.name || name || (receiptId ? `voucher-${receiptId}` : "");

  useEffect(() => {
    setError("");
    setZoom(1);
    if (file) {
      const url = URL.createObjectURL(file);
      setBlobUrl(url);
      setMime(file.type || "");
      setLoading(false);
      return () => URL.revokeObjectURL(url);
    }
    if (!receiptId) {
      setBlobUrl("");
      setMime("");
      setLoading(false);
      return;
    }
    let active = true;
    let createdUrl = "";
    setLoading(true);
    fetch(`/api/receipts/${receiptId}`, { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) throw new Error("No se pudo cargar la vista previa del voucher.");
        const contentType = res.headers.get("content-type") || "";
        const blob = await res.blob();
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setMime(contentType || blob.type || "");
        setBlobUrl(createdUrl);
      })
      .catch((err) => {
        if (active) setError((err as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [receiptId, file]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  const isImage =
    mime.startsWith("image/") || /\.(png|jpe?g)$/i.test(displayName);
  const isPdf =
    mime.includes("pdf") || /\.pdf$/i.test(displayName);

  if (!receiptId && !file) {
    return (
      <div className="voucher-panel voucher-empty">
        <FileText size={26} />
        <strong>Sin voucher adjunto</strong>
        <small>Cuando se adjunte o genere el comprobante aparecerá aquí.</small>
      </div>
    );
  }

  return (
    <>
      <div className="voucher-panel">
        <div className="voucher-toolbar">
          <div className="voucher-file-meta">
            {isImage ? <ImageIcon size={15} /> : <FileText size={15} />}
            <span title={displayName}>{displayName || title}</span>
            <small className="voucher-type-pill">
              {isImage ? "IMG" : isPdf ? "PDF" : "DOC"}
            </small>
          </div>
          <div className="voucher-actions">
            {isImage ? (
              <>
                <button
                  type="button"
                  className="voucher-tool-btn"
                  aria-label="Alejar voucher"
                  onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))}
                >
                  <ZoomOut size={14} />
                </button>
                <button
                  type="button"
                  className="voucher-tool-btn"
                  aria-label="Acercar voucher"
                  onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)))}
                >
                  <ZoomIn size={14} />
                </button>
              </>
            ) : null}
            {blobUrl ? (
              <>
                <button
                  type="button"
                  className="voucher-tool-btn"
                  aria-label="Ampliar voucher"
                  title="Ver en grande"
                  onClick={() => setExpanded(true)}
                >
                  <Maximize2 size={14} />
                </button>
                <a
                  className="voucher-tool-btn"
                  href={blobUrl}
                  download={displayName || "voucher"}
                  aria-label="Descargar voucher"
                  title="Descargar"
                >
                  <Download size={14} />
                </a>
                {receiptId ? (
                  <a
                    className="voucher-tool-btn"
                    href={`/api/receipts/${receiptId}`}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Abrir voucher en nueva pestaña"
                    title="Abrir en pestaña nueva"
                  >
                    <ExternalLink size={14} />
                  </a>
                ) : null}
              </>
            ) : null}
          </div>
        </div>

        <div className="voucher-stage">
          {loading ? (
            <p className="muted">Cargando vista previa del voucher…</p>
          ) : error ? (
            <div className="voucher-fallback">
              <p className="muted">{error}</p>
              {receiptId ? (
                <a
                  className="button outline-green"
                  href={`/api/receipts/${receiptId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink size={15} />
                  Abrir comprobante
                </a>
              ) : null}
            </div>
          ) : blobUrl && isImage ? (
            <div className="voucher-img-scroll">
              <img
                src={blobUrl}
                alt={title}
                className="voucher-img"
                style={{ transform: `scale(${zoom})` }}
                onClick={() => setExpanded(true)}
              />
            </div>
          ) : blobUrl && isPdf ? (
            <iframe
              src={`${blobUrl}#toolbar=0&navpanes=0`}
              title={title}
              className="voucher-pdf-frame"
            />
          ) : (
            <div className="voucher-fallback">
              <FileText size={24} />
              <p className="muted">Vista previa lista</p>
            </div>
          )}
        </div>
      </div>

      {expanded && blobUrl ? (
        <div
          className="voucher-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={() => setExpanded(false)}
        >
          <div
            className="voucher-lightbox-inner"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="voucher-lightbox-head">
              <strong>
                {title} · {displayName}
              </strong>
              <div className="voucher-actions">
                <a
                  className="button outline-green"
                  href={blobUrl}
                  download={displayName || "voucher"}
                >
                  <Download size={15} />
                  Descargar
                </a>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Cerrar vista ampliada"
                  onClick={() => setExpanded(false)}
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="voucher-lightbox-body">
              {isImage ? (
                <img src={blobUrl} alt={title} className="voucher-lightbox-img" />
              ) : (
                <iframe
                  src={blobUrl}
                  title={title}
                  className="voucher-lightbox-pdf"
                />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
