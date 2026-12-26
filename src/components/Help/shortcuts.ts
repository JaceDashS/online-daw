/**
 * 단축키 창에 보이는 목록의 단일 출처입니다.
 * 키나 마우스 동작을 더하거나 바꾸면 해당 묶음에 한 줄을 함께 고칩니다.
 */
export interface ShortcutGroup {
  title: string;
  items: ReadonlyArray<readonly [keys: string, action: string]>;
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    title: 'General',
    items: [
      ['Space', 'Play or pause'],
      ['R', 'Start or stop recording'],
      ['L', 'Turn the loop on or off'],
      ['?', 'Show this list'],
      ['Escape', 'Close an open menu or window'],
      ['Ctrl+S', 'Save the project'],
      ['Ctrl+Shift+S', 'Save as (desktop app)'],
      ['Ctrl+Z', 'Undo'],
      ['Ctrl+Y or Ctrl+Shift+Z', 'Redo'],
      ['Ctrl+A', 'Select all parts and audio clips, or all notes in the piano roll'],
      ['Ctrl+C, Ctrl+X, Ctrl+V', 'Copy, cut, or paste at the playhead'],
      ['Ctrl+D', 'Duplicate the selected parts, clips or notes'],
      ['Enter', 'Merge the selected parts or notes'],
      ['Delete or Backspace', 'Delete the selection'],
      ['Q', 'Toggle quantize'],
      ['N', 'Toggle metronome'],
      ['F', 'Toggle auto scroll'],
      ['M', 'Mute the selected track'],
      ['S', 'Solo the selected track'],
    ],
  },
  {
    title: 'Tools',
    items: [
      ['1', 'Pointer'],
      ['2', 'Draw tool on or off'],
      ['3', 'Split mode on or off'],
      ['4', 'Merge mode on or off'],
    ],
  },
  {
    title: 'Arrangement',
    items: [
      ['Click', 'Select a part'],
      ['Ctrl+click or Shift+click', 'Select several parts'],
      ['Drag a part', 'Move it'],
      ['Ctrl+drag a part', 'Duplicate it'],
      ['Drag a part edge', 'Resize it'],
      ['Double-click a part', 'Open the piano roll'],
      ['Double-click an empty place', 'Add a one bar part'],
      ['Draw tool + drag', 'Add a part over the dragged bars'],
      ['Alt+drag an empty place', 'Add a part of any length'],
      ['Alt+click a part', 'Split it'],
      ['Drag an empty place', 'Select parts in a box'],
      ['Shift+wheel', 'Scroll sideways'],
      ['Alt+wheel', 'Zoom'],
    ],
  },
  {
    title: 'Audio clips',
    items: [
      ['Drag a clip', 'Move it, also to another audio track'],
      ['Ctrl+drag a clip', 'Duplicate it'],
      ['Drag a clip edge', 'Trim it, dragging back brings the sound back'],
      ['Drag a top corner of a clip', 'Fade in or out'],
      ['Drag the gain line up or down', 'Change the clip gain'],
      ['Double-click the gain line', 'Reset the gain'],
      ['Alt+click a clip', 'Split it'],
      ['Escape while dragging', 'Cancel the drag'],
      ['Drop audio files', 'Import them'],
    ],
  },
  {
    title: 'Ruler',
    items: [
      ['Click or drag', 'Move the playhead'],
      ['Ctrl+click', 'Set the start of the range'],
      ['Alt+click', 'Set the end of the range'],
      ['Ctrl+Alt+drag', 'Draw a range for looping and MIDI export'],
      ['Drag a range handle', 'Move that end'],
      ['Shift+wheel', 'Scroll sideways'],
      ['Alt+wheel', 'Zoom'],
    ],
  },
  {
    title: 'Piano roll',
    items: [
      ['Double-click', 'Add a note'],
      ['Draw tool + click or drag', 'Add a note, drag to set its length'],
      ['Alt+drag an empty place', 'Draw a note'],
      ['Click or drag a note', 'Select or move it'],
      ['Ctrl+drag a note', 'Duplicate it'],
      ['Drag a note edge', 'Resize it'],
      ['Alt+click a note', 'Split it'],
      ['Drag an empty place', 'Select notes in a box'],
      ['Arrow keys', 'Move the selected notes'],
      ['Ctrl+Q', 'Quantize the selected notes'],
      ['Hold V + wheel', 'Change the velocity of the selected notes'],
      ['Escape', 'Clear the selection or close the editor'],
      ['Shift+wheel', 'Scroll sideways'],
      ['Alt+wheel', 'Zoom'],
      ['Click a key', 'Hear it'],
    ],
  },
  {
    title: 'Velocity and sustain',
    items: [
      ['Drag a velocity bar', 'Change the velocity, of all selected notes together'],
      ['Alt+drag on the sustain tab', 'Draw a pedal range'],
      ['Drag a pedal range edge', 'Resize it'],
      ['Delete', 'Remove the selected pedal range'],
    ],
  },
  {
    title: 'Tracks and controls',
    items: [
      ['Double-click a track name', 'Rename the track'],
      ['Drag the bottom edge of a track', 'Change its height'],
      ['Double-click volume or pan', 'Reset it'],
      ['Wheel over volume, pan, BPM or zoom', 'Change the value'],
      ['Drag BPM up or down', 'Change the tempo'],
      ['Enter in the BPM box', 'Confirm the tempo'],
      ['Arrow Up or Down on an effect', 'Reorder the effect'],
    ],
  },
  {
    title: 'Inspector tabs',
    items: [
      ['Arrow Left or Right on a tab', 'Switch between Effects and Todo'],
      ['Home or End on a tab', 'Go to the first or last tab'],
      ['Enter in the Todo fields', 'Add or save a todo'],
      ['Escape while editing a todo', 'Cancel the edit'],
    ],
  },
];
