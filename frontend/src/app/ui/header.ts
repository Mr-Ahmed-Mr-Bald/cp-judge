import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, Router } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { ThemeService } from '../core/theme.service';

@Component({
  selector: 'app-header',
  imports: [RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="bar">
      <div class="container inner">
        <a routerLink="/problems" class="brand">
          <span class="mark">CJ</span>
          <span class="name">CP Judge</span>
        </a>

        <nav class="nav">
          <a routerLink="/problems" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }">
            Problems
          </a>
          @if (auth.isLoggedIn()) {
            <a routerLink="/submissions" routerLinkActive="active">Submissions</a>
            <a routerLink="/settings" routerLinkActive="active">Settings</a>
          }
        </nav>

        <div class="spacer"></div>

        <button
          type="button"
          class="btn btn-ghost btn-sm icon-btn"
          (click)="theme.toggle()"
          [attr.aria-label]="theme.isDark() ? 'Switch to light theme' : 'Switch to dark theme'"
          [title]="theme.isDark() ? 'Switch to light theme' : 'Switch to dark theme'"
        >
          {{ theme.isDark() ? '☾' : '☀' }}
        </button>

        @if (auth.isLoggedIn()) {
          <div class="account">
            @if (auth.isExpiringSoon()) {
              <span class="chip warn" title="Your login token is about to expire. Log in again to renew it.">
                session ending
              </span>
            }
            <a routerLink="/settings" class="handle" [title]="'Signed in as ' + auth.user()?.email">
              {{ auth.handle() }}
              @if (auth.isAdmin()) {
                <span class="role">admin</span>
              }
            </a>
            <button type="button" class="btn btn-sm" (click)="logout()">Log out</button>
          </div>
        } @else {
          <div class="account">
            <a routerLink="/login" class="btn btn-sm">Log in</a>
            <a routerLink="/register" class="btn btn-sm btn-primary">Register</a>
          </div>
        }
      </div>
    </header>
  `,
})
export class Header {
  protected readonly auth = inject(AuthService);
  protected readonly theme = inject(ThemeService);
  private readonly router = inject(Router);

  protected logout(): void {
    this.auth.logout();
    void this.router.navigate(['/problems']);
  }
}