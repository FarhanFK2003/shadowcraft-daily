import { context, requestExpandedMode } from '@devvit/web/client';
import { isDateKey, puzzleNumber, utcDateKey } from '../shared/puzzle';

const startButton = document.getElementById('start-button');
const puzzleLabel = document.getElementById('puzzle-label');

startButton?.addEventListener('click', (event) => {
  requestExpandedMode(event, 'game');
});

// Daily posts carry their puzzle date; fall back to today's UTC puzzle.
function postPuzzleDate(): unknown {
  try {
    return context.postData?.puzzleDate;
  } catch {
    return undefined; // context is unavailable outside Reddit
  }
}
const postDate = postPuzzleDate();
const date = isDateKey(postDate) ? postDate : utcDateKey();
if (puzzleLabel) puzzleLabel.textContent = `Daily puzzle #${puzzleNumber(date)}`;
