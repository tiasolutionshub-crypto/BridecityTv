import './ModeratorControls.css'
type ModeratorAction = {
  label: string
  description: string
}

const actions: ModeratorAction[] = [
  {
    label: 'Admit Participants',
    description: 'Review and admit waiting participants.'
  },
  {
    label: 'Manage Microphones',
    description: 'Control participant audio permissions.'
  },
  {
    label: 'Manage Cameras',
    description: 'Control participant video permissions.'
  },
  {
    label: 'Screen Sharing',
    description: 'Manage screen-sharing permissions.'
  },
  {
    label: 'Remove Participant',
    description: 'Remove a participant from the conference.'
  },
  {
    label: 'Manage Conference',
    description: 'Manage conference session operations.'
  }
]

export default function ModeratorControls() {
  return (
    <section
      className="studio-moderator-controls"
      aria-label="Moderator controls"
    >
      <h3>Moderator Control Panel</h3>

      <p>
        These controls require an authorized moderator
        and an active conference session.
      </p>

      <div className="studio-moderator-actions">
        {actions.map((action) => (
          <div
            className="studio-moderator-action"
            key={action.label}
          >
            <div>
              <strong>{action.label}</strong>
              <p>{action.description}</p>
            </div>

            <button
              type="button"
              disabled
              title="Requires authorized moderator session"
            >
              Unavailable
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}
