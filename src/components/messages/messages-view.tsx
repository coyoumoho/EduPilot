"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MessagesSquare, Send, Paperclip, FileText, CheckCheck, Check, Clock, Plus, MessageSquare } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useAction, useApp } from "@/components/providers/app-provider";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { PageHeader, Skeleton, EmptyState } from "@/components/ui/stat";
import { apiGet, apiFetch, OutboxQueuedError } from "@/lib/offline";

/**
 * Parent communication center — shared by the admin, teacher and parent
 * portals. The DATA scope differs per role (server-enforced); the UI is the same.
 *
 * Messaging rules honored here:
 * - a message written while offline goes to the outbox and displays as
 *   "pending" — it is NEVER shown as delivered/read until the server
 *   confirms it;
 * - read receipts are displayed from server data only;
 * - attachments ≤ 1.5 MB travel with the message and download via a
 *   permission-checked endpoint.
 */

interface Conversation {
  id: number;
  student_id: number;
  parent_id: number;
  title: string;
  last_message_at: string | null;
  last_message_preview: string | null;
  student_no?: string;
  student_first_name?: string;
  student_last_name?: string;
  class_name?: string | null;
  parent_first_name?: string;
  parent_last_name?: string;
}

interface Message {
  id: number;
  conversation_id: number;
  sender_type: "staff" | "parent";
  sender_name: string | null;
  body: string;
  sent_at: string;
  delivered_at: string | null;
  read_at: string | null;
  attachment: { id: number; name: string; mime: string; size: number } | null;
}

interface PendingLocal {
  body: string;
  at: number;
  attachmentName?: string;
}

export function MessagesView({
  portal,
  openable,
  openCandidates,
}: {
  portal: "admin" | "teacher" | "parent";
  openable?: { students: { id: number; name: string; class_name: string | null; parents: { parent_id: number; name: string }[] }[] };
  openCandidates?: boolean;
}) {
  const { t, fmtDate } = useLang();
  const action = useAction();
  const { online } = useApp();
  const toastRef = useRef<((kind: "error", text: string) => void) | null>(null);
  const { toast } = useApp();
  toastRef.current = (kind, text) => toast(kind, text);

  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [query, setQuery] = useState("");
  const [msgQuery, setMsgQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [attachment, setAttachment] = useState<{ name: string; mime: string; size: number; data: string } | null>(null);
  const [pendingLocal, setPendingLocal] = useState<PendingLocal[]>([]);
  const [openModal, setOpenModal] = useState(false);
  const [openStudent, setOpenStudent] = useState<number | "">("");
  const [openParent, setOpenParent] = useState<number | "">("");
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const viewerType: "staff" | "parent" = portal === "parent" ? "parent" : "staff";

  const loadConversations = useCallback(async (q?: string) => {
    const d = await apiGet<{ conversations: Conversation[] }>(`/api/messages/conversations${q ? `?q=${encodeURIComponent(q)}` : ""}`);
    setConversations(d?.conversations ?? []);
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  const loadMessages = useCallback(
    async (conv: Conversation) => {
      setSelected(conv);
      setMessages(null);
      const d = await apiGet<{ messages: Message[] }>(`/api/messages?conversation_id=${conv.id}${msgQuery ? `&q=${encodeURIComponent(msgQuery)}` : ""}`);
      setMessages(d?.messages ?? []);
      void loadConversations(); // refresh last-message/preview + receipts
    },
    [msgQuery, loadConversations]
  );

  useEffect(() => {
    if (messages) bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages, pendingLocal]);

  // when the outbox drains (sync succeeded), pending drafts become sent — reload
  useEffect(() => {
    const onOutbox = (e: Event) => {
      const count = (e as CustomEvent).detail as number;
      if (count === 0 && pendingLocal.length) {
        setPendingLocal([]);
        if (selected) void loadMessages(selected);
      }
    };
    window.addEventListener("edupilot-outbox", onOutbox);
    return () => window.removeEventListener("edupilot-outbox", onOutbox);
  }, [pendingLocal.length, selected, loadMessages]);

  const send = useCallback(async () => {
    if (!selected || (!draft.trim() && !attachment)) return;
    const body = draft;
    const att = attachment;
    setDraft("");
    setAttachment(null);
    if (fileRef.current) fileRef.current.value = "";
    try {
      await apiFetch("/api/messages", {
        method: "POST",
        body: {
          conversation_id: selected.id,
          body,
          attachment: att ? { name: att.name, mime: att.mime, size: att.size, data: att.data } : null,
        },
      });
      if (selected) void loadMessages(selected);
    } catch (err) {
      if (err instanceof OutboxQueuedError) {
        // queued offline → show as PENDING (never as delivered/read)
        setPendingLocal((p) => [...p, { body, at: Date.now(), attachmentName: att?.name }]);
      } else {
        setDraft(body); // restore draft on real error
        if (att) setAttachment(att);
        toastRef.current?.("error", (err as { message?: string; code?: string }).message ?? t("common.error"));
      }
    }
  }, [selected, draft, attachment, loadMessages, t]);

  const onPickFile = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      if (file.size > 1.5 * 1024 * 1024) {
        toastRef.current?.("error", `${t("msg.attachHint")}`);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || "");
        const base64 = dataUrl.split(",")[1] ?? "";
        setAttachment({ name: file.name, mime: file.type || "application/octet-stream", size: file.size, data: base64 });
      };
      reader.readAsDataURL(file);
    },
    [action]
  );

  const openConversation = useCallback(async () => {
    if (!openStudent || !openParent) return;
    const okRes = await action(
      async () => {
        await apiFetch("/api/messages/conversations", {
          method: "POST",
          body: { student_id: Number(openStudent), parent_id: Number(openParent), title: "" },
        });
      },
      { success: t("msg.newConversation") }
    );
    if (okRes) {
      setOpenModal(false);
      setOpenStudent("");
      setOpenParent("");
      void loadConversations();
    }
  }, [openStudent, openParent, action, t, loadConversations]);

  const students = openable?.students ?? [];
  const studentOptions = students.filter((s) => !openStudent || true);
  const parentOptions = students.find((s) => s.id === Number(openStudent))?.parents ?? [];

  return (
    <div className="animate-slideup">
      <PageHeader
        title={t("msg.title")}
        subtitle={t("msg.subtitle")}
        actions={
          openCandidates ? (
            <Button size="sm" onClick={() => setOpenModal(true)}>
              <Plus className="size-3.5" /> {t("msg.newConversation")}
            </Button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        {/* ---------- conversation list ---------- */}
        <Card className="lg:col-span-1">
          <CardHeader
            title={t("msg.inbox")}
            actions={
              <div className="flex items-center gap-1">
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("msg.searchPlaceholder")}
                  className="h-8 w-36"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void loadConversations(query || undefined);
                  }}
                />
              </div>
            }
          />
          <div className="divide-y divide-[var(--color-line)] max-h-[520px] overflow-y-auto">
            {conversations === null && (
              <div className="p-4 space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-12" />
                ))}
              </div>
            )}
            {conversations?.length === 0 && <EmptyState icon={<MessagesSquare className="size-6" />} title={t("msg.noConversations")} />}
            {conversations?.map((c) => (
              <button
                key={c.id}
                onClick={() => void loadMessages(c)}
                className={`w-full text-start px-4 py-3 hover:bg-navy-50 transition-colors ${selected?.id === c.id ? "bg-navy-50" : ""}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium text-navy-900 truncate">
                    {c.student_first_name} {c.student_last_name}
                    <span className="text-navy-400 font-normal"> · {t("msg.with")} </span>
                    {c.parent_first_name} {c.parent_last_name}
                  </p>
                  {c.last_message_at && <span className="text-[10px] text-navy-300 shrink-0">{fmtDate(c.last_message_at)}</span>}
                </div>
                <p className="text-xs text-navy-400 truncate mt-0.5">
                  {c.class_name ? `${c.class_name} · ` : ""}
                  {c.last_message_preview ?? "—"}
                </p>
              </button>
            ))}
          </div>
        </Card>

        {/* ---------- thread ---------- */}
        <Card className="lg:col-span-2 min-h-[520px] flex flex-col">
          {!selected ? (
            <div className="py-20">
              <EmptyState icon={<MessageSquare className="size-6" />} title={t("msg.selectConversation")} />
            </div>
          ) : (
            <>
              <CardHeader
                title={`${selected.student_first_name} ${selected.student_last_name}`}
                subtitle={`${t("msg.parent")}: ${selected.parent_first_name} ${selected.parent_last_name}${selected.class_name ? ` · ${selected.class_name}` : ""}`}
                actions={
                  <div className="flex items-center gap-2">
                    <Input
                      value={msgQuery}
                      onChange={(e) => setMsgQuery(e.target.value)}
                      placeholder={t("msg.searchMessages")}
                      className="h-8 w-40"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void loadMessages(selected);
                      }}
                    />
                  </div>
                }
              />
              <div className="px-4 grow overflow-y-auto max-h-[380px] space-y-3 pb-4">
                {messages === null && <Skeleton className="h-24" />}
                {messages?.length === 0 && <EmptyState title={t("msg.noConversations")} />}
                {messages?.map((m) => {
                  const mine = m.sender_type === viewerType;
                  return (
                    <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                      <div
                        className={`max-w-[75%] rounded-2xl px-3.5 py-2.5 ${
                          mine ? "bg-teal-600 text-white rounded-ee-sm" : "bg-navy-50 text-navy-900 rounded-es-sm"
                        }`}
                      >
                        <p className="text-[10px] opacity-70 mb-0.5">
                          {mine ? t("msg.you") : (m.sender_name ?? t("msg.school"))} · {fmtDate(m.sent_at)}
                        </p>
                        <p className="text-sm whitespace-pre-wrap break-words">{m.body}</p>
                        {m.attachment && (
                          <a
                            href={`/api/messages/attachments/${m.attachment.id}`}
                            className={`mt-2 inline-flex items-center gap-1.5 text-xs underline underline-offset-2 ${mine ? "text-white" : "text-teal-700"}`}
                            download
                          >
                            <FileText className="size-3.5" /> {m.attachment.name} · {Math.round((m.attachment.size / 1024) * 10) / 10} KB · {t("msg.download")}
                          </a>
                        )}
                        {mine && (
                          <p className="flex items-center gap-1 text-[10px] opacity-70 mt-1 justify-end">
                            {m.read_at ? (
                              <span className="inline-flex items-center gap-0.5">
                                <CheckCheck className="size-3" /> {t("msg.read")}
                              </span>
                            ) : m.delivered_at ? (
                              <span className="inline-flex items-center gap-0.5">
                                <Check className="size-3" /> {t("msg.delivered")}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5">
                                <Clock className="size-3" /> {t("msg.sent")}
                              </span>
                            )}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* offline pending drafts — shown as PENDING only, never delivered */}
                {pendingLocal.map((p, i) => (
                  <div key={`pend-${i}`} className="flex justify-end">
                    <div className="max-w-[75%] rounded-2xl px-3.5 py-2.5 bg-teal-600/60 text-white rounded-ee-sm border border-dashed border-teal-400/50">
                      <p className="text-[10px] opacity-70 mb-0.5 inline-flex items-center gap-1">
                        <Clock className="size-3" /> {t("msg.pending")}
                      </p>
                      <p className="text-sm whitespace-pre-wrap">{p.body}</p>
                      {p.attachmentName && <p className="text-[10px] mt-1 opacity-70">📎 {p.attachmentName}</p>}
                      <p className="text-[9px] mt-1 opacity-60">{t("msg.pendingHint")}</p>
                    </div>
                  </div>
                ))}
                <div ref={bottomRef} />
              </div>

              <div className="border-t border-[var(--color-line)] p-3 space-y-2">
                {attachment && (
                  <div className="flex items-center gap-2 text-xs text-navy-500 bg-navy-50 rounded-lg px-3 py-2">
                    <Paperclip className="size-3.5" />
                    <span className="truncate grow">
                      {attachment.name} · {Math.round((attachment.size / 1024) * 10) / 10} KB
                    </span>
                    <button className="text-navy-400 hover:text-navy-700" onClick={() => setAttachment(null)}>
                      ✕
                    </button>
                  </div>
                )}
                <div className="flex items-end gap-2">
                  <button
                    className="p-2 rounded-lg text-navy-400 hover:text-navy-700 hover:bg-navy-50"
                    title={t("msg.attach")}
                    onClick={() => fileRef.current?.click()}
                    type="button"
                  >
                    <Paperclip className="size-4" />
                  </button>
                  <input ref={fileRef} type="file" className="hidden" onChange={(e) => onPickFile(e.target.files?.[0])} />
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={t("msg.bodyPlaceholder")}
                    rows={1}
                    className="field-input grow resize-none min-h-9 max-h-32"
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void send();
                      }
                    }}
                  />
                  <Button onClick={() => void send()} disabled={!draft.trim() && !attachment}>
                    <Send className="size-4" /> {t("msg.send")}
                  </Button>
                </div>
                <p className="text-[10px] text-navy-300">{t("msg.attachHint")}</p>
              </div>
            </>
          )}
        </Card>
      </div>

      {/* ---------- open conversation modal (staff) ---------- */}
      <Modal open={openModal} onClose={() => setOpenModal(false)} title={t("msg.newConversation")}>
        <div className="space-y-4 w-full">
          <Field label={t("msg.openFor")}>
            <Select
              value={String(openStudent)}
              onChange={(e) => {
                setOpenStudent(e.target.value ? Number(e.target.value) : "");
                setOpenParent("");
              }}
            >
              <option value="">—</option>
              {studentOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.class_name ? `(${s.class_name})` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("msg.chooseParent")}>
            <Select value={String(openParent)} onChange={(e) => setOpenParent(e.target.value ? Number(e.target.value) : "")}>
              <option value="">—</option>
              {parentOptions.map((p) => (
                <option key={p.parent_id} value={p.parent_id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpenModal(false)}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void openConversation()} disabled={!openStudent || !openParent}>
              {t("common.confirm")}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
