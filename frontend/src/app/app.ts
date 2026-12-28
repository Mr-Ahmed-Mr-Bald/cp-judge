import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Header } from './ui/header';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, Header],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-header />
    <main>
      <router-outlet />
    </main>
    <footer class="foot">
      <div class="container">
        <span class="faint">C++17 · judged in Docker sandboxes · one submission at a time</span>
      </div>
    </footer>
  `,
})
export class App {}