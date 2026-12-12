import { MarkdownService } from '../core/markdown.service';
import { followStatementAnchor } from './statement-navigation';

describe('Statement navigation', () => {
  it('follows rendered footnotes, backlinks, and notes without navigating to the app root', () => {
    const html = new MarkdownService().render(String.raw`OR\footnote{See the [notes](#notes).}

## Note

Bitwise OR explanation.`);
    const destinations = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => ({
      id: match[1],
      scrollIntoView: jasmine.createSpy('scrollIntoView'),
      focus: jasmine.createSpy('focus'),
      hasAttribute: () => false,
      setAttribute: jasmine.createSpy('setAttribute'),
    }));
    const links = [...html.matchAll(/ href="#([^"]+)"/g)];
    expect(links.length).toBe(3);
    for (const link of links) {
      const anchor = { getAttribute: () => `#${link[1]}` };
      const preventDefault = jasmine.createSpy('preventDefault');
      const event = {
        button: 0,
        target: { closest: () => anchor },
        currentTarget: { contains: () => true, querySelectorAll: () => destinations },
        preventDefault,
      } as unknown as MouseEvent;
      followStatementAnchor(event);
      expect(preventDefault).toHaveBeenCalled();
      const destination = destinations.find((element) => element.id === link[1]);
      expect(destination).toBeDefined();
      expect(destination!.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
      expect(destination!.focus).toHaveBeenCalledWith({ preventScroll: true });
    }
  });

  it('leaves external links and modified clicks to the browser', () => {
    const preventDefault = jasmine.createSpy('preventDefault');
    followStatementAnchor({
      button: 0,
      target: { closest: () => null },
      preventDefault,
    } as unknown as MouseEvent);
    followStatementAnchor({ button: 0, ctrlKey: true, preventDefault } as unknown as MouseEvent);
    expect(preventDefault).not.toHaveBeenCalled();
  });
});
