/**
 * Whether the home page may put the cursor in the note box.
 *
 * On the first run the setup command comes before the box, so the cursor stays out until the person has saved a note.
 * It never leaves something else that holds focus, such as the Search dialog.
 */
export function mayFocusNote({ choosingProject, firstRun, projectsLoaded, noteSaved, focusElsewhere }: {
  choosingProject: boolean;
  firstRun: boolean;
  projectsLoaded: boolean;
  noteSaved: boolean;
  focusElsewhere: boolean;
}): boolean {
  if (choosingProject || focusElsewhere) return false;
  return noteSaved || (projectsLoaded && !firstRun);
}
