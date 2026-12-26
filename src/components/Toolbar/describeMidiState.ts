import type { MidiInputState } from '../../core/midi-input/midiInput';

/** MIDI 메뉴와 설정 창이 같은 상태 문장을 씁니다. */
export function describeMidiState({ status, devices, selectedId }: MidiInputState): { label: string; text: string } {
  if (status === 'unsupported') {
    return { label: 'MIDI input not supported', text: 'This browser has no MIDI input. Use Chrome, Edge, Firefox or the desktop app.' };
  }
  if (status === 'idle') return { label: 'MIDI input not connected', text: 'Connect a MIDI keyboard to play and record.' };
  if (status === 'requesting') return { label: 'Waiting for MIDI permission', text: 'Allow MIDI access in the browser prompt.' };
  if (status === 'denied') {
    return { label: 'MIDI access not allowed', text: 'Allow MIDI devices in the site settings of your browser, then reload or try again.' };
  }
  if (status === 'no-device') {
    return {
      label: 'No MIDI device',
      text: selectedId === null
        ? 'Plug in a MIDI keyboard. It connects by itself.'
        : 'The chosen device is not connected. Plug it in or choose All inputs.',
    };
  }
  const active = devices.filter(device => selectedId === null || device.id === selectedId);
  const name = active.map(device => device.name).join(', ');
  return { label: `MIDI connected: ${name}`, text: `Connected: ${name}. Play to hear the selected track.` };
}
