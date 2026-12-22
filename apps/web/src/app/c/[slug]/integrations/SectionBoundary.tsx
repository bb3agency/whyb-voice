"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";

import { Panel } from "@/components/console/panel";
import { NoticeBox, SECONDARY_BUTTON_SM } from "@/components/ui";

/**
 * One part of the Integrations page, isolated: its parts read different vendors' answers, and a
 * field one of them lacks (a page newer than the API during a release) must not take the
 * accounts, destinations and deliveries beside it off the screen. React catches a render error
 * only in a class component. The error's own message goes to the operator, never the person.
 */
export class SectionBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[whyb] integrations section failed", {
      section: this.props.name,
      name: error.name,
      message: error.message,
      stack: info.componentStack?.split("\n").slice(0, 3).join("\n"),
    });
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <Panel>
        <NoticeBox
          tone="warn"
          role="status"
          title={`We could not show ${this.props.name}`}
          action={
            <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => this.setState({ failed: false })}>
              Try again
            </button>
          }
        >
          The rest of this page still works.
        </NoticeBox>
      </Panel>
    );
  }
}
