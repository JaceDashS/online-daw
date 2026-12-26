import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/theme.css'
import './index.css'
import App from './App.tsx'

import { applyTheme, getStoredTheme } from './utils/theme'
import { blockStrayFileDrops } from './utils/blockStrayFileDrops'
import { startProjectRecovery } from './core/recovery/projectRecovery'
import { captureInviteCode } from './core/sync/inviteLink'

// 테마를 첫 렌더 전에 한 번 적용 (툴바가 없는 모바일 안내 화면·서비스 공지 토스트도 테마를 따르도록)
applyTheme(getStoredTheme())

blockStrayFileDrops()

// 첫 편집보다 먼저 프로젝트 이벤트를 구독해야 한다.
startProjectRecovery()

// 초대 링크의 룸 코드는 라우터가 주소를 읽기 전에 가져오고 지운다.
captureInviteCode()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
