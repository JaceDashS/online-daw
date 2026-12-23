import React, { useEffect, useState } from 'react';
import { useUIState } from '../../store/uiStore';
import { getJaceSession, subscribeJaceSession, type JaceSessionState } from '../../core/auth/jaceSession';
import { isDevBuild } from '../../utils/apiConfig';

const DeveloperPanel = React.lazy(() => import('./DeveloperPanel'));
const AdminPreviewPanel = React.lazy(() => import('./AdminPreviewPanel'));

/**
 * 관리자(또는 로컬 개발 모드)에게만 필요한 패널 코드를 그때 받아온다.
 * 영역별 권한 판정은 각 패널이 그대로 담당한다.
 */
const AdminPanels: React.FC = () => {
  const ui = useUIState();
  const [session, setSession] = useState<JaceSessionState>(() => getJaceSession());
  useEffect(() => subscribeJaceSession(setSession), []);
  const isAdmin = session.status === 'signed-in' && session.isAdmin;

  return (
    <React.Suspense fallback={null}>
      {(isAdmin || (isDevBuild() && ui.devModeEnabled)) && <DeveloperPanel />}
      {isAdmin && <AdminPreviewPanel />}
    </React.Suspense>
  );
};

export default AdminPanels;
