import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { Camera, X } from 'lucide-react';

type ScanResult = { name: string; requiresExpiry: boolean };
type StatusKind = 'info' | 'success' | 'error';
type Props = {
  paused: boolean;
  children?: ReactNode;
  pauseSeconds: number;
  autoResume: boolean;
  isArabic: boolean;
  onClose: () => void;
  onDetected: (code: string) => Promise<ScanResult>;
};

export default function BarcodeScannerModal({ paused, children, pauseSeconds, autoResume, isArabic, onClose, onDetected }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const lastScanned = useRef(new Map<string, number>());
  const processing = useRef(new Set<string>());
  const [status, setStatus] = useState('');
  const [statusKind, setStatusKind] = useState<StatusKind>('info');
  const [flash, setFlash] = useState(false);
  const pausedUntil = useRef(0);
  const [waitingResume, setWaitingResume] = useState(false);
  const t = (ar: string, en: string) => isArabic ? ar : en;
  const pausedRef = useRef(paused);

  // Editing the pending item suspends reading; the pause restarts when editing ends.
  useEffect(() => {
    if (pausedRef.current && !paused && autoResume) pausedUntil.current = Date.now() + pauseSeconds * 1000;
    pausedRef.current = paused;
  }, [paused, autoResume, pauseSeconds]);

  useEffect(() => {
    let active = true;
    const reader = new BrowserMultiFormatReader(undefined, {
      delayBetweenScanAttempts: 200,
      delayBetweenScanSuccess: 350,
    });
    const video = videoRef.current;
    if (!video) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatusKind('error');
      setStatus(t('الكاميرا غير متاحة في هذا المتصفح أو عنوان الموقع غير آمن', 'Camera access is unavailable in this browser or the page is not secure'));
      return;
    }
    if (!window.isSecureContext) {
      setStatusKind('error');
      setStatus(t('تشغيل الكاميرا يتطلب HTTPS أو localhost', 'Camera access requires HTTPS or localhost'));
      return;
    }
    setStatus(t('جارٍ تشغيل الكاميرا...', 'Starting camera...'));
    let stream: MediaStream | null = null;
    const handleResult = async (result: { getText: () => string } | undefined) => {
      if (!active || !result) return;
      const code = result.getText().trim();
      const now = Date.now();
      if (!code || pausedRef.current || now < pausedUntil.current || processing.current.size || processing.current.has(code) || now - (lastScanned.current.get(code) || 0) < 1500) return;
      processing.current.add(code);
      try {
        const scanned = await onDetectedRef.current(code);
        if (!active) return;
        lastScanned.current.set(code, Date.now());
        pausedUntil.current = autoResume ? Date.now() + pauseSeconds * 1000 : Infinity;
        setWaitingResume(!autoResume);
        setFlash(true);
        window.setTimeout(() => setFlash(false), 350);
        setStatusKind('success');
        setStatus(scanned.requiresExpiry
          ? t(`تمت قراءة ${scanned.name}. أدخل تاريخ الانتهاء.`, `${scanned.name} scanned. Enter its expiry date.`)
          : t(`تمت قراءة ${scanned.name}`, `${scanned.name} scanned`));
      } catch (error) {
        if (active) {
          setStatusKind('error');
          setStatus(error instanceof Error ? error.message : t('تعذر العثور على الصنف', 'Item lookup failed'));
        }
      } finally {
        processing.current.delete(code);
      }
    };
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
        if (!active) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        video.srcObject = stream;
        const controls = await reader.decodeFromVideoElement(video, handleResult);
        if (!active) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
        if (!video.videoWidth || !video.videoHeight) throw new Error(t('بدأت الكاميرا دون صورة؛ أعد المحاولة أو تحقق من اختيار الكاميرا', 'The camera started without a video image. Retry or check the selected camera.'));
        setStatus(t('الكاميرا جاهزة؛ وجّهها نحو الباركود', 'Camera ready. Point it at a barcode.'));
      } catch (error) {
        controlsRef.current?.stop();
        controlsRef.current = null;
        stream?.getTracks().forEach(track => track.stop());
        if (!active) return;
        setStatusKind('error');
        const name = error instanceof DOMException ? error.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setStatus(t('لم يُمنح إذن الكاميرا؛ اسمح للتطبيق باستخدامها من نافذة الإذن أو إعدادات Android ثم أعد المحاولة', 'Camera permission was denied. Allow camera access in the system prompt or Android settings, then try again.'));
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setStatus(t('لا توجد كاميرا متاحة على هذا الجهاز', 'No camera is available on this device'));
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          setStatus(t('الكاميرا مستخدمة من تطبيق آخر؛ أغلقه وأعد المحاولة', 'The camera is being used by another application. Close it and try again.'));
        } else {
          setStatus(error instanceof Error ? error.message : t('تعذر تشغيل الكاميرا', 'Could not start the camera'));
        }
      }
    })();
    return () => {
      active = false;
      controlsRef.current?.stop();
      controlsRef.current = null;
      for (const track of stream?.getTracks() || []) track.stop();
      video.pause();
      video.srcObject = null;
    };
  }, [isArabic]);

  return (
    <div className="modal-backdrop scanner-backdrop">
      <section className={`lookup-modal scanner-dialog ${children ? 'has-card' : ''}`} role="dialog" aria-modal="true" aria-labelledby="scanner-title">
        <header className="modal-heading scanner-heading">
          <div><span className="eyebrow"><span className="eyebrow-line" />{t('إدخال الصنف', 'ITEM ENTRY')}</span><h2 id="scanner-title">{t('قارئ الباركود', 'Barcode scanner')}</h2></div>
          <button type="button" className="secondary-button scanner-close" onClick={onClose}><X size={15} />{t('إغلاق الكاميرا', 'Close camera')}</button>
        </header>
        <div className={`scanner-frame ${flash ? 'scanner-flash' : ''}`}>
          <video ref={videoRef} muted playsInline />
          <div className="scanner-guide" aria-hidden="true"><i /></div>
          <Camera className="scanner-camera-icon" size={17} />
        </div>
        <div className={`scanner-status scanner-status-${statusKind}`} role={statusKind === 'error' ? 'alert' : 'status'}>{status || t('بانتظار قراءة الباركود', 'Waiting for barcode')}</div>
        {waitingResume && <button type="button" className="primary-button" onClick={() => { pausedUntil.current = 0; setWaitingResume(false); }}>{t('استئناف القراءة', 'Resume scanning')}</button>}
        {children}
      </section>
    </div>
  );
}