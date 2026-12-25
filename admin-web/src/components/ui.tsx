import { showDialog } from '../../../design-system/dialog';
import { type ReactNode, useId, useState } from 'react';
import { MIN_PASSWORD_LENGTH, generateTempPassword, passwordLength } from '../lib/kdf';

export function Modal(props: {
  title: string;
  onClose: () => void;
  /** While true the dialog cannot be dismissed (a request is in flight). */
  busy?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  const { title, onClose, busy = false, wide = false, children } = props;
  const titleId = useId();

  return (
    <dialog className="casla-dialog" ref={showDialog} aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => event.target === event.currentTarget && !busy && onClose()}
    >
      <div className={wide ? 'modal modal-wide' : 'modal'}>
        <header className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-button" onClick={onClose} disabled={busy} aria-label="Đóng">
            ×
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{props.label}</span>
      {props.children}
      {props.hint && <span className="field-hint">{props.hint}</span>}
    </label>
  );
}

export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p className="note note-error" role="alert">
      {message}
    </p>
  );
}

export function Badge({ tone, children }: { tone: 'neutral' | 'good' | 'warn' | 'bad' | 'accent'; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function CopyButton({ text, label = 'Sao chép' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? 'Đã sao chép' : label}
    </button>
  );
}

/** Shows a just-set password once, with the reminder that it cannot be shown again. */
export function SecretPanel({ identifier, password }: { identifier: string; password: string }) {
  return (
    <div className="secret">
      <dl>
        <dt>Mã định danh</dt>
        <dd>{identifier}</dd>
        <dt>Mật khẩu tạm</dt>
        <dd className="secret-value">{password}</dd>
      </dl>
      <CopyButton text={password} label="Sao chép mật khẩu" />
      <p className="note note-warn">
        Mật khẩu này chỉ hiện một lần. Hệ thống không lưu mật khẩu nên không thể xem lại; nếu làm mất, hãy đặt lại mật khẩu
        mới.
      </p>
    </div>
  );
}

export interface PasswordChoiceValue {
  mode: 'generate' | 'manual';
  manual: string;
}

/** Resolve the choice to a password, or to an error message when the manual one is too short. */
export function resolvePassword(choice: PasswordChoiceValue): { password: string } | { error: string } {
  if (choice.mode === 'generate') return { password: generateTempPassword() };
  if (passwordLength(choice.manual) < MIN_PASSWORD_LENGTH) {
    return { error: `Mật khẩu phải dài ít nhất ${MIN_PASSWORD_LENGTH} ký tự.` };
  }
  return { password: choice.manual };
}

export function PasswordChoice(props: { value: PasswordChoiceValue; onChange: (value: PasswordChoiceValue) => void }) {
  const { value, onChange } = props;
  const group = useId();
  return (
    <fieldset className="choice">
      <legend>Mật khẩu</legend>
      <label>
        <input
          type="radio"
          name={group}
          checked={value.mode === 'generate'}
          onChange={() => onChange({ ...value, mode: 'generate' })}
        />
        Tự sinh mật khẩu tạm ngẫu nhiên
      </label>
      <label>
        <input
          type="radio"
          name={group}
          checked={value.mode === 'manual'}
          onChange={() => onChange({ ...value, mode: 'manual' })}
        />
        Tự nhập
      </label>
      {value.mode === 'manual' && (
        <input
          type="text"
          className="input"
          autoComplete="off"
          placeholder={`Ít nhất ${MIN_PASSWORD_LENGTH} ký tự`}
          aria-label="Mật khẩu tự nhập"
          value={value.manual}
          onChange={(event) => onChange({ ...value, manual: event.target.value })}
        />
      )}
    </fieldset>
  );
}

export function ConfirmDialog(props: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={props.title} onClose={props.onClose} busy={busy}>
      <div className="modal-body">
        <p>{props.message}</p>
        <ErrorNote message={error} />
      </div>
      <footer className="modal-footer">
        <button type="button" className="button" onClick={props.onClose} disabled={busy}>
          Huỷ
        </button>
        <button
          type="button"
          className={props.danger ? 'button button-danger' : 'button button-primary'}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await props.onConfirm();
            } catch (failure) {
              setError(failure instanceof Error ? failure.message : String(failure));
              setBusy(false);
            }
          }}
        >
          {busy ? 'Đang xử lý…' : props.confirmLabel}
        </button>
      </footer>
    </Modal>
  );
}
