import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Verdict } from '../core/models';
import { verdictInfo } from '../core/verdict';

@Component({
  selector: 'app-verdict-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (info(); as badge) {
      <span class="badge" [class]="'badge tone-' + badge.tone" [title]="badge.hint">
        <span class="code">{{ verdict() }}</span>
        @if (!compact()) {
          <span class="label">{{ badge.label }}</span>
        }
      </span>
    } @else {
      <span class="badge tone-pending" title="Not judged yet">
        <span class="label">Pending</span>
      </span>
    }
  `,
})
export class VerdictBadge {
  readonly verdict = input.required<Verdict | null>();
  /** Shows only the two-letter code, for dense tables. */
  readonly compact = input(false);

  protected readonly info = computed(() => verdictInfo(this.verdict()));
}