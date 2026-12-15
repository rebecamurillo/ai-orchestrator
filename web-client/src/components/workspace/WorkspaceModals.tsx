/** The workspace's three modals; their values are captured when one opens, so a poll never closes it. */
import type { RefObject } from 'react';

import ForceStartModal from '../initiative/ForceStartModal';
import ReopenStepModal from '../initiative/ReopenStepModal';
import type { InitiativeDetail } from '../../lib/initiative/page';
import type { ReopenOrigin } from '../../lib/initiative/reopen';
import CancelInitiativeDialog from './CancelInitiativeDialog';

export interface ForceValues {
  current: string;
  next: string;
  parkSeq: number;
  workflow: string;
  nextWorkflow: string | null;
}

export interface ReopenValues {
  origin: ReopenOrigin;
  runId: string | null;
}

export type ModalKind = 'force' | 'cancel' | 'reopen' | null;

interface Props {
  detail: InitiativeDetail;
  modal: ModalKind;
  force: ForceValues | null;
  reopen: ReopenValues | null;
  cancelRef: RefObject<HTMLButtonElement | null>;
  onClose(): void;
  onReopened(stepId: string): void;
}

export default function WorkspaceModals(props: Props) {
  const { detail, modal, force, reopen, onClose } = props;
  if (modal === 'force' && force) {
    return (
      <ForceStartModal initiativeId={detail.id} slug={detail.slug} {...force} onClose={onClose} />
    );
  }
  if (modal === 'reopen' && reopen) {
    return (
      <ReopenStepModal
        detail={detail}
        {...reopen}
        onClose={onClose}
        onReopened={props.onReopened}
      />
    );
  }
  if (modal === 'cancel') {
    return <CancelInitiativeDialog detail={detail} opener={props.cancelRef} onClose={onClose} />;
  }
  return null;
}
