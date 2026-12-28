// Scripted replies for the offline rehearsal. No provider or real session is involved.
export const agents = ['Astra', 'Opus', 'Neon'];

export const brief = {
  question: 'Should a guest see a whole workspace or just the project they were invited to?',
  context: 'Some guests work on several projects. They must never see unrelated client work.',
  options: ['Project only', 'Whole workspace', 'Project bundle'],
};

export const proposals = [
  {
    choice: 'Project only',
    reason: 'Even a project name can reveal a client deal.',
    risk: 'A guest may need several invitations.',
    check: 'Search for a second project and try opening it by link.',
    assumption: 'One workspace can serve several clients.',
  },
  {
    choice: 'Whole workspace',
    reason: 'One invite lets a guest move between related projects.',
    risk: 'A new project might become visible by mistake.',
    check: 'Add a private project after the invite and inspect the guest view.',
    assumption: 'Teams keep one workspace per client.',
  },
  {
    choice: 'Project bundle',
    reason: 'One invite can list several hand-picked projects.',
    risk: 'The host might include an extra project.',
    check: 'Invite a guest to two of three projects and try opening all three.',
    assumption: 'The host knows the full scope up front.',
  },
];

export const challenges = [
  {
    peer: 'B',
    critique: 'A client can have two projects with different audiences.',
    reflection: 'I kept the narrower scope and added a check for old links.',
    choice: 'Project only',
    reason: 'Each invitation makes its boundary clear.',
    risk: 'A saved link might still open after access ends.',
    check: 'Revoke an invite and reopen its saved link.',
    assumption: 'The owner can send another invitation when needed.',
  },
  {
    peer: 'A',
    critique: 'A hidden project could still appear in search suggestions.',
    reflection: 'I changed my mind because a project name alone could reveal a private deal.',
    choice: 'Project only',
    reason: 'New work stays private until someone invites the guest.',
    risk: 'Search may reveal unrelated clients.',
    check: 'Type part of a private project name and inspect the suggestions.',
    assumption: 'Even project titles are confidential.',
  },
  {
    peer: 'A',
    critique: 'Separate invites can leave one project open when a contract ends.',
    reflection: 'I still favor bundles because access should end together.',
    choice: 'Project bundle',
    reason: 'One action can remove every project in a contract.',
    risk: 'A host might revoke unrelated work too.',
    check: 'Revoke a bundle and confirm a separate invite still works.',
    assumption: 'Projects in the same contract share an end date.',
  },
];
