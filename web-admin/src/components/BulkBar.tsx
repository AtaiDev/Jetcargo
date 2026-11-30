/**
 * Массовые действия с выбранными товарами: смена статуса и отметка об оплате.
 *
 * Панель прилипает к низу экрана, пока что-то выбрано. Перед действием сервер
 * «примеряет» его (dry run) — в подтверждении видно, сколько товаров изменится,
 * какие пропустятся и почему, и какой долг останется. Выдача оформляется как
 * настоящая выдача (по одной на клиента) и попадает в историю выдач.
 */
import { useCallback, useEffect, useState } from "react";

import { apiError } from "../api/client";
import { bulkPay, bulkStatus, type BulkStatusResult, type Item, type ItemStatus } from "../api/domain";
import { css } from "../design/css";

const NUM = "font-variant-numeric:tabular-nums;letter-spacing:-.01em";
import { Icon } from "../design/icons";
import { HButton, ModalCancel, ModalError, ModalShell, ST, btnPrimary, type ModalTone } from "../design/ui";
import { STATUS_LABEL, som } from "../lib/cargo";
import { emit } from "../lib/events";

type Toast = (kind: "success" | "error", text: string) => void;

/** Выбор товаров на экране. Сбрасывается сам при смене фильтров/страницы (resetKey). */
export function useSelection(resetKey: unknown) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  useEffect(() => setSelected(new Set()), [resetKey]);
  const onSelect = useCallback((ids: number[], on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);
  const clear = useCallback(() => setSelected(new Set()), []);
  return { selected, onSelect, clear };
}

type Pending =
  | { kind: "status"; status: ItemStatus; check: BulkStatusResult }
  | { kind: "pay"; count: number; amount: number };

export default function BulkBar({
  items,
  selected,
  onClear,
  toast,
}: {
  /** Товары на экране (из них берутся выбранные для сумм). */
  items: Item[];
  selected: Set<number>;
  onClear: () => void;
  toast: Toast;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const live = items.filter((i) => selected.has(i.id));
  // Пока панель уезжает — показываем последний выбор, чтобы она не опустела на глазах.
  const [snap, setSnap] = useState<Item[]>([]);
  const [leaving, setLeaving] = useState(false);
  const liveKey = live.map((i) => i.id).join(",");
  useEffect(() => {
    if (live.length) {
      setSnap(live);
      setLeaving(false);
      return;
    }
    if (!snap.length) return;
    setLeaving(true);
    const t = window.setTimeout(() => {
      setSnap([]);
      setLeaving(false);
    }, 320);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey]);
  const chosen = live.length ? live : snap;
  if (!chosen.length && !pending) return null;

  const ids = chosen.map((i) => i.id);
  const sum = chosen.reduce((s, i) => s + i.sale, 0);
  const debt = chosen.reduce((s, i) => s + i.debt, 0);

  async function prepareStatus(status: ItemStatus) {
    setBusy(true);
    try {
      setPending({ kind: "status", status, check: await bulkStatus(ids, status, true) });
    } catch (e) {
      toast("error", apiError(e));
    } finally {
      setBusy(false);
    }
  }

  async function preparePay() {
    setBusy(true);
    try {
      const r = await bulkPay(ids, true);
      setPending({ kind: "pay", count: r.items, amount: r.amount });
    } catch (e) {
      toast("error", apiError(e));
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    if (!pending) return;
    if (pending.kind === "status") {
      const r = await bulkStatus(ids, pending.status);
      toast(
        "success",
        pending.status === "issued"
          ? `Выдано товаров: ${r.changed}${r.customers > 1 ? ` (клиентов: ${r.customers})` : ""}`
          : `Статус «${STATUS_LABEL[pending.status]}»: ${r.changed} тов.`
      );
    } else {
      const r = await bulkPay(ids);
      toast("success", `Оплата принята: ${r.items} тов. на ${som(r.amount)}`);
    }
    setPending(null);
    onClear();
    emit("cargo:changed");
  }

  const statusBtn = (s: ItemStatus) => (
    <button key={s} type="button" className="bk-btn" disabled={busy || leaving} onClick={() => prepareStatus(s)}>
      <span className="bk-dot" style={{ background: ST[s].dot }} />
      {STATUS_LABEL[s]}
    </button>
  );

  return (
    <>
      {chosen.length > 0 && (
        // Внешний слой на всю ширину центрирует панель; сама панель двигается только по вертикали.
        <div className="bk-wrap">
          <div className={"bk-bar" + (leaving ? " out" : "")} role="toolbar" aria-label="Действия с выбранными">
            <span className="bk-count">
              <b key={chosen.length}>{chosen.length}</b>
            </span>
            <span className="bk-info">
              <b>Выбрано</b>
              <small>
                {som(sum)}
                {debt > 0 ? <em> · долг {som(debt)}</em> : null}
              </small>
            </span>
            <span className="bk-sep" />
            <span className="bk-lbl">Перевести в</span>
            <span className="bk-group">{(["in_stock", "issued", "ordered"] as ItemStatus[]).map(statusBtn)}</span>
            {debt > 0 && (
              <button type="button" className="bk-btn bk-pay" disabled={busy || leaving} onClick={preparePay}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M20 6 9 17l-5-5" />
                </svg>
                Оплачено
              </button>
            )}
            <button type="button" className="bk-x" onClick={onClear} title="Снять выбор" aria-label="Снять выбор">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {pending && <BulkModal pending={pending} chosen={chosen} onClose={() => setPending(null)} onRun={run} />}
    </>
  );
}

// --- Подтверждение массового действия -------------------------------------------------------

const TONE_OF: Record<ItemStatus, ModalTone> = { ordered: "amber", in_stock: "accent", issued: "green" };
const ICON_OF: Record<ItemStatus, string> = { ordered: "orders", in_stock: "receive", issued: "issue" };
/** Подсказка, когда ни один товар не подошёл. */
const CAN_DO: Record<ItemStatus, string> = {
  issued: "Выдать можно только товары, которые лежат на складе. Сначала примите их на «Приёме товара».",
  in_stock: "Выберите товары в другом статусе — те, что уже на складе, переводить не нужно.",
  ordered: "Выберите товары в другом статусе — заказанные уже в нём.",
};

/**
 * Что именно произойдёт: плитки с итогами, список товаров «было → станет», пропущенные с причинами
 * и предупреждение о долге. Если менять нечего — одно окно-пояснение с кнопкой «Понятно».
 */
function BulkModal({ pending, chosen, onClose, onRun }: { pending: Pending; chosen: Item[]; onClose: () => void; onRun: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await onRun();
    } catch (e) {
      setError(apiError(e, "Не удалось выполнить"));
      setBusy(false);
    }
  }

  if (pending.kind === "pay") {
    const owing = chosen.filter((i) => i.debt > 0);
    return (
      <ModalShell
        title="Отметить оплаченными?"
        subtitle={
          <span style={css(NUM)}>
            {pending.count} {plural(pending.count, "товар", "товара", "товаров")} · остаток долга {som(pending.amount)}
          </span>
        }
        icon={<span style={css("font-size:17px;font-weight:500")}>с</span>}
        tone="green"
        onClose={onClose}
        width={520}
        footer={
          <>
            <ModalCancel>Отмена</ModalCancel>
            <HButton onClick={confirm} disabled={busy} s={btnPrimary + ";min-width:160px"} hover="background:var(--accent-hover)">
              {busy ? "Записываю…" : `Принять ${som(pending.amount)}`}
            </HButton>
          </>
        }
      >
        <div className="mf-body mf-cust bkm">
          <div className="mf-card" style={css("justify-content:space-between")}>
            <span style={css("font-size:12.5px;color:var(--text-3)")}>Будет записано оплат на</span>
            <span style={css(NUM + ";font-size:22px;font-weight:500;color:var(--green)")}>{som(pending.amount)}</span>
          </div>
          {owing.length > 0 && (
            <div>
              <div className="bk-label">Чей долг закроется</div>
              <div className="bk-list thin-scroll">
                {owing.map((i) => (
                  <div key={i.id} className="bk-row">
                    <ItemName i={i} />
                    <span />
                    <span style={css(NUM + ";font-size:13px;font-weight:500;color:var(--amber);white-space:nowrap")}>{som(i.debt)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="mf-hint">Оплаты попадут в финансы сегодняшним днём. Ошибочную оплату можно отменить в карточке товара.</div>
          <ModalError text={error} />
        </div>
      </ModalShell>
    );
  }

  const { status, check } = pending;
  const skippedIds = new Set(check.skipped.map((s) => s.id));
  const moving = chosen.filter((i) => !skippedIds.has(i.id));
  const n = check.changed;
  const sum = moving.reduce((s, i) => s + i.sale, 0);
  const things = (k: number) => `${k} ${plural(k, "товар", "товара", "товаров")}`;
  const title = !n ? "Нечего менять" : status === "issued" ? `Выдать ${things(n)}?` : `Перевести ${things(n)} в «${STATUS_LABEL[status]}»?`;

  return (
    <ModalShell
      title={title}
      subtitle={
        n ? (
          <span style={css(NUM)}>
            {status === "issued" && `${check.customers} ${plural(check.customers, "клиент", "клиента", "клиентов")} · `}
            на {som(sum)}
            {check.skipped.length > 0 && ` · ${check.skipped.length} пропустится`}
          </span>
        ) : (
          "Ни один из выбранных товаров не подходит для этого действия"
        )
      }
      icon={<Icon name={ICON_OF[status]} size={18} />}
      tone={n ? TONE_OF[status] : "amber"}
      onClose={onClose}
      width={560}
      footer={
        n ? (
          <>
            <ModalCancel>Отмена</ModalCancel>
            <HButton onClick={confirm} disabled={busy} s={btnPrimary + ";min-width:170px"} hover="background:var(--accent-hover)">
              {busy ? "Секунду…" : status === "issued" ? `Выдать ${things(n)}` : `Перевести ${things(n)}`}
            </HButton>
          </>
        ) : (
          <ModalCancel>Понятно</ModalCancel>
        )
      }
    >
      <div className="mf-body mf-cust bkm">
        {/* Список товаров: имя и клиент слева, код справа */}
        {n > 0 && moving.length > 0 && (
          <div className="bkl thin-scroll">
            {moving.map((i, k) => (
              <div key={i.id} className="bkl-row" style={{ animationDelay: `${0.08 + Math.min(k, 6) * 0.04}s` }}>
                <span className="bkl-av">{(i.name.trim()[0] ?? "•").toUpperCase()}</span>
                <span className="bkl-t">
                  <b>{i.name}</b>
                  <small>
                    {i.customer_name} · {som(i.sale)}
                  </small>
                </span>
                {i.code ? <span className="bkl-code">{i.code}</span> : <span className="bkl-code sk" aria-label="без кода" />}
              </div>
            ))}
          </div>
        )}

        {/* Пропущенные — с причинами */}
        {check.skipped.length > 0 && (() => {
          const reasons = [...check.skipped.reduce((m, x) => m.set(x.reason, (m.get(x.reason) ?? 0) + 1), new Map<string, number>())];
          return (
            <div className="bks">
              {reasons.length > 1 && (
                <div className="bks-chips">
                  {reasons.map(([reason, k]) => (
                    <span key={reason}>
                      {reason}
                      <b>{k}</b>
                    </span>
                  ))}
                </div>
              )}
              <div className="bks-list thin-scroll">
                {check.skipped.map((x, k) => (
                  <div key={x.id} className="bks-row" style={{ animationDelay: `${0.08 + Math.min(k, 6) * 0.04}s` }}>
                    <span className="bkl-av">{(x.name.trim()[0] ?? "•").toUpperCase()}</span>
                    <b>{x.name}</b>
                    {reasons.length > 1 && <small>{x.reason}</small>}
                  </div>
                ))}
              </div>
            </div>
          );
        })()}

        {status === "issued" && (check.weight_som ?? 0) > 0 && n > 0 && (
          <div className="bk-warn" style={css("background:var(--violet-tint);color:var(--violet)")}>
            Вместе с выдачей берётся вес по уведомлениям: <b>{som(check.weight_som ?? 0)}</b> — отметится как оплаченный сразу.
          </div>
        )}
        {n === 0 && (
          <div className="bks-tip">
            <span aria-hidden>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3z" />
              </svg>
            </span>
            {CAN_DO[status]}
          </div>
        )}
        <ModalError text={error} />
      </div>
    </ModalShell>
  );
}

function ItemName({ i }: { i: Item }) {
  return (
    <span style={css("min-width:0")}>
      <span style={css("display:block;font-size:13px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis")}>{i.name}</span>
      <span style={css("display:block;font-size:12px;color:var(--text-4);white-space:nowrap;overflow:hidden;text-overflow:ellipsis")}>
        {i.customer_name}
        {i.code ? ` · ${i.code}` : ""}
      </span>
    </span>
  );
}


function plural(n: number, one: string, few: string, many: string): string {
  const a = n % 10;
  const b = n % 100;
  if (a === 1 && b !== 11) return one;
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few;
  return many;
}
