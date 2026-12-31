/** When a screen fails, what was done on it isn't lost: it can be opened again. */
import { Component, type ReactNode } from "react";

type Props = { children: ReactNode; /** What to show instead; `again` tries the screen once more. */ instead(again: () => void): ReactNode };

export class Rescue extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.instead(() => this.setState({ failed: false })) : this.props.children;
  }
}
