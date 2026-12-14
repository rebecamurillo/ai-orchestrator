/**
 * The request (EXPERIENCE § 4.5; ARCHITECTURE § 5 Request): attribution, Asked, Why the run
 * stopped, To answer read, Choices, Note, Send answer — answered here. The `stop` a body
 * carries is the `park_seq` on screen when the card was chosen, never a later poll's (AD-24);
 * a poll that brings another stop resets the choice and keeps the note. A conversation stop is
 * the same pane with the turn's question as Asked and the composer as Note.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useStore } from '@nanostores/react';

import type { components } from '../../api/schema';
import { prefilledBudget } from '../../lib/run/budget';
import { bannerText, type RunDetailOut } from '../../lib/run/detail';
import {
  afterLine,
  answerSentText,
  attributionLine,
  canSend,
  choiceBody,
  conversationAsked,
  material,
  refusalText,
  requestChoices,
  requestVars,
  sendLabel,
  STOP_CHANGED_NOTICE,
  whyReference,
} from '../../lib/run/request';
import { askedLine, type ChoiceKind } from '../../lib/run/request-copy';
import type { SessionOut } from '../../lib/run/session';
import type { SignalIn } from '../../lib/run/signals';
import { $answerRequest, takeAnswerFocus } from '../../stores/answer-focus';
import { $requestDraft, markSent, setNote } from '../../stores/request-draft';
import ArtifactModal from '../run/ArtifactModal';
import QuestionBlock from '../run/QuestionBlock';
import RequestChoices from './RequestChoices';
import '../state/state.css';

type ProblemDetail = components['schemas']['ProblemDetail'];
type RunFileOut = components['schemas']['RunFileOut'];

export interface RequestProps {
  runId: string;
  detail: RunDetailOut;
  session: SessionOut | null;
  plannedFile: RunFileOut | null;
  posting: boolean;
  onAnswer: (body: SignalIn) => Promise<ProblemDetail | null>;
  onMessage: (text: string) => Promise<ProblemDetail | null>;
}

const REPLY_AFTER = 'the next turn of the conversation runs with your message';
const PLAN_STALE_NOTE = 'Re-read the file on the branch to see what changed.';

function newRunHref(run: RunDetailOut['run']): string {
  const params = new URLSearchParams({
    template: run.template,
    project: run.project,
    repository: run.repository,
    branch: run.branch,
  });
  return `/workflows/new?${params.toString()}`;
}

function Why({ detail }: { detail: RunDetailOut }) {
  const park = detail.alert?.park_kind ?? null;
  const reference = whyReference(detail);
  return (
    <section className="rp-request-sec" aria-label="Why the run stopped">
      <span className="rp-request-label">Why the run stopped</span>
      {(park === 'blocked' || park === 'misconfigured') && detail.alert ? (
        <QuestionBlock alert={detail.alert} />
      ) : (
        <p>{bannerText(detail)}</p>
      )}
      {reference !== null ? <p className="rp-request-ref">{reference}</p> : null}
      {park === 'plan_stale' ? (
        <p>
          {PLAN_STALE_NOTE} <a href={newRunHref(detail.run)}>start a new run</a>
        </p>
      ) : null}
    </section>
  );
}

export default function Request({
  runId,
  detail,
  session,
  plannedFile,
  posting,
  onAnswer,
  onMessage,
}: RequestProps) {
  const draft = useStore($requestDraft);
  const note = draft.runId === runId ? draft.note : '';
  const parkSeq = detail.run.park_seq ?? 0;
  const [choice, setChoice] = useState<{ kind: ChoiceKind; stop: number } | null>(null);
  const [mode, setMode] = useState('restart');
  const [amount, setAmount] = useState(() => prefilledBudget(detail.cost));
  const [refusal, setRefusal] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const park = detail.alert?.park_kind ?? null;
  const conversation = park === 'conversation';
  const vars = requestVars(detail);
  const choices = requestChoices(detail, vars);
  const chosen = choices.find((c) => c.kind === choice?.kind) ?? null;
  const reading = material(detail, runId, plannedFile);

  useEffect(() => {
    if (choice !== null && choice.stop === parkSeq) return;
    setRefusal(null);
    setAmount(prefilledBudget(detail.cost));
    if (choice === null) return;
    setChoice(null);
    setNotice(STOP_CHANGED_NOTICE);
  }, [parkSeq]);

  useEffect(() => {
    function focusFirst(): void {
      const form = formRef.current;
      const target =
        form?.querySelector<HTMLInputElement>('input[name="request-choice"]') ??
        form?.querySelector<HTMLTextAreaElement>('textarea');
      target?.focus();
    }
    if (takeAnswerFocus()) focusFirst();
    return $answerRequest.listen(() => {
      takeAnswerFocus();
      focusFirst();
    });
  }, []);

  function choose(kind: ChoiceKind): void {
    setChoice({ kind, stop: parkSeq });
    setMode(kind === 'retry' && detail.reply_available ? 'session' : 'restart');
    setNotice(null);
    setRefusal(null);
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (conversation) {
      const text = note.trim();
      if (!text || posting) return;
      const problem = await onMessage(text);
      if (problem) setRefusal(refusalText(problem));
      else markSent(runId, answerSentText(new Date(), 'reply', REPLY_AFTER), parkSeq);
      return;
    }
    if (choice === null || chosen === null) return;
    if (!canSend({ choice: choice.kind, note, amount, posting })) return;
    const body = choiceBody(detail, choice.kind, { note, mode, amount }, choice.stop);
    const problem = await onAnswer(body);
    if (problem) {
      setRefusal(refusalText(problem));
      return;
    }
    markSent(runId, answerSentText(new Date(), chosen.label, chosen.after), choice.stop);
    setChoice(null);
  }

  const sendable = conversation
    ? note.trim().length > 0 && !posting
    : canSend({ choice: choice?.kind ?? null, note, amount, posting });
  const noteLabel = conversation
    ? 'Your reply'
    : choice?.kind === 'answer'
      ? 'Your answer'
      : 'Note (optional — sent with Answer and Retry)';

  return (
    <>
      <form
        id="request"
        ref={formRef}
        className="rp-request"
        aria-labelledby="request-asked"
        onSubmit={(event) => void submit(event)}
      >
        <span className="state state-rule rp-state-rule" data-state="waiting" aria-hidden="true" />
        <p className="rp-request-attrib">{attributionLine(detail)}</p>
        <section className="rp-request-sec">
          <span className="rp-request-label">Asked</span>
          <p id="request-asked" className="rp-request-asked">
            {conversation ? conversationAsked(session, detail) : askedLine(park, vars)}
          </p>
        </section>
        {conversation ? null : <Why detail={detail} />}
        {reading.length > 0 ? (
          <section className="rp-request-sec" aria-label="To answer, read">
            <span className="rp-request-label">To answer, read</span>
            <ul className="rp-request-material">
              {reading.map((item) => (
                <li key={item.path}>
                  {item.href ? (
                    <a href={item.href} target="_blank" rel="noreferrer">
                      {item.label}
                    </a>
                  ) : (
                    <button
                      type="button"
                      className="rp-btn rp-btn-quiet rp-btn-sm"
                      onClick={() => setViewing(item.path)}
                    >
                      {item.label}
                    </button>
                  )}
                  {item.planned && plannedFile ? (
                    <details>
                      <summary>Planned story</summary>
                      <pre className="rp-now-last">{plannedFile.content}</pre>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {notice !== null ? (
          <p className="rp-notice" role="status">
            {notice}
          </p>
        ) : null}
        {conversation ? null : (
          <fieldset className="rp-choices">
            <legend className="rp-request-label">Choices</legend>
            <RequestChoices
              detail={detail}
              choices={choices}
              chosen={choice?.kind ?? null}
              onChoose={choose}
              mode={mode}
              onMode={setMode}
              amount={amount}
              onAmount={setAmount}
            />
          </fieldset>
        )}
        <label className="rp-request-sec">
          <span className="rp-request-label">{noteLabel}</span>
          <textarea
            rows={3}
            value={note}
            onChange={(event) => setNote(runId, event.target.value)}
          />
        </label>
        <div className="rp-request-send">
          <button type="submit" className="rp-btn rp-btn-primary" disabled={!sendable}>
            {conversation ? 'Send' : sendLabel(choice?.kind ?? null)}
          </button>
          {conversation ? null : (
            <span className="rp-request-after">{afterLine(chosen, choices.length)}</span>
          )}
        </div>
        {refusal !== null ? (
          <p className="rp-request-refusal" role="alert">
            <span
              className="state state-rule rp-state-rule"
              data-state="failed"
              aria-hidden="true"
            />
            {refusal}
          </p>
        ) : null}
      </form>
      {viewing !== null ? (
        <ArtifactModal
          runId={runId}
          path={viewing}
          run={detail.run}
          folder={detail.header.meta.folder}
          onClose={() => setViewing(null)}
        />
      ) : null}
    </>
  );
}
