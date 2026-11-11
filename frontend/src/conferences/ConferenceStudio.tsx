import { ProgrammeManagement } from './ProgrammeManagement';
import { useState } from 'react'
import './ConferenceStudio.css'
import ModeratorControls from './ModeratorControls'
import ConferencePermissionStatus from './ConferencePermissionStatus'
import ProgrammeBrowser from './ProgrammeBrowser'

type Panel = 'participants' | 'chat' | 'programme'

export default function ConferenceStudio() {
  const [panel, setPanel] = useState<Panel>('participants')

  return (
    <section className="conference-studio">
      <div className="studio-heading">
        <div>
          <span className="studio-eyebrow">
            BRIDE CITY CONNECT V2
          </span>
          <h1>Conference Studio</h1>
          <p>
            Interactive conferencing, programme participation
            and collaborative communication.
          </p>
        </div>
        <span className="studio-status">
          Studio preview — Not connected
        </span>
      </div>

      <div className="studio-layout">
        <div className="studio-main">
          <div className="studio-stage">
            <div className="stage-content">
              <div className="stage-symbol">BC</div>
              <h2>Welcome to Bride City Connect</h2>
              <p>
                The conference video stage will appear here
                when a session is connected.
              </p>
            </div>
            <span className="stage-label">
              Conference stage · 16:9
            </span>
          </div>

          <div className="studio-toolbar"
               aria-label="Conference controls">
            <button disabled title="Requires LiveKit integration">
              Microphone
            </button>
            <button disabled title="Requires LiveKit integration">
              Camera
            </button>
            <button disabled title="Requires LiveKit integration">
              Share Screen
            </button>
            <button disabled title="Requires conference session">
              Raise Hand
            </button>
            <button disabled title="Requires conference session">
              Leave
            </button>
          </div>

          <div className="studio-moderator-preview">
            <ConferencePermissionStatus />
            <ModeratorControls />
          </div>

          <ProgrammeBrowser />
      <ProgrammeManagement />

          <div className="studio-information">
            <h3>Conference Information</h3>
            <p>
              No conference is connected. Programme scheduling,
              invitation access and live media will be integrated
              with the existing V2 backend.
            </p>
          </div>
        </div>

        <aside className="studio-sidebar">
          <div className="studio-tabs"
               aria-label="Conference information panels">
            <button
              className={panel === 'participants' ? 'selected' : ''}
              onClick={() => setPanel('participants')}>
              People
            </button>
            <button
              className={panel === 'chat' ? 'selected' : ''}
              onClick={() => setPanel('chat')}>
              Chat
            </button>
            <button
              className={panel === 'programme' ? 'selected' : ''}
              onClick={() => setPanel('programme')}>
              Details
            </button>
          </div>

          <div className="studio-panel">
            {panel === 'participants' && (
              <>
                <h3>Participants</h3>
                <p>No participants connected.</p>
                <div className="studio-empty">
                  Participants and their authorized roles
                  will appear when a conference starts.
                </div>
                <div className="studio-role-reference">
                  <h4>Conference Participation Roles</h4>
                  <ul>
                    <li>Invisible Observer</li>
                    <li>Visible Observer</li>
                    <li>Participator</li>
                    <li>Voter</li>
                    <li>Judge</li>
                    <li>Visitor</li>
                  </ul>
                  <p>Role assignment will become available when conference access controls are connected.</p>
                </div>
              </>
            )}

            {panel === 'chat' && (
              <>
                <h3>Conference Chat</h3>
                <p>Messaging is not connected yet.</p>
                <div className="studio-empty">
                  Live conference messaging will be
                  enabled after backend integration.
                </div>
              </>
            )}

            {panel === 'programme' && (
              <>
                <h3>Programme Details</h3>
                <p>No programme selected.</p>
                <div className="studio-empty">
                  Programme title, schedule, access policy
                  and moderator details will appear here.
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
    </section>
  )
}
