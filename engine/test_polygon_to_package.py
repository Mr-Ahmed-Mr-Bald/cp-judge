import unittest
from pathlib import Path

from polygon_to_package import build_statement, convert_latex_lists, tex_to_markdown


class StatementConversionTests(unittest.TestCase):
    def test_itemize_keeps_formulas_and_surrounding_prose(self):
        converted, _ = tex_to_markdown(r"Before.\begin{itemize}\item $0 \to 1$.\item $1 \to 3$.\end{itemize}After.")
        self.assertEqual(converted, "Before.\n\n- $0 \\to 1$.\n\n- $1 \\to 3$.\n\nAfter.")

    def test_enumerate_keeps_wrapped_lines_and_paragraphs_in_the_item(self):
        source = r"""\begin{enumerate}
  \item Remove a character
    from $s$.

    Another paragraph with $x_i$.
  \item Append $s$ to $t$.
\end{enumerate}"""
        converted, _ = tex_to_markdown(source)
        self.assertEqual(converted, "1. Remove a character\n   from $s$.\n\n   Another paragraph with $x_i$.\n\n1. Append $s$ to $t$.")

    def test_nested_lists_keep_their_hierarchy(self):
        source = r"\begin{enumerate}\item Parent\begin{itemize}\item Child\end{itemize}\item Next\end{enumerate}"
        converted = convert_latex_lists(source).strip()
        self.assertEqual(converted, "1. Parent\n\n   - Child\n\n1. Next")

    def test_notes_follow_all_examples_in_future_imports(self):
        statement = build_statement(Path('.'), {
            'legend': 'Problem.',
            'notes': 'Explanation.',
            'sampleTests': [
                {'input': '1', 'output': '2'},
                {'input': '3', 'output': '4'},
            ],
        }, {'title': 'Test'})
        self.assertLess(statement.index('## Example 2'), statement.index('## Note'))
        self.assertTrue(statement.rstrip().endswith('Explanation.'))

    def test_prose_formatting_does_not_modify_math(self):
        formula = r"$\textbf{MEX}(\{p_l, p_{l+1}, p_r\})$"
        string = r"$$s = \texttt{abacaba},\quad x < y$$"
        source = r"\textbf{MEX} and \texttt{word}: " + formula + "\n" + string
        converted, _ = tex_to_markdown(source)
        self.assertEqual(converted, "**MEX** and `word`: " + formula + "\n" + string)

    def test_footnotes_keep_math_and_convert_prose(self):
        source = r"Value\footnote{The \textbf{MEX} of $\{0, 2\}$ is $1$.}"
        converted, _ = tex_to_markdown(source)
        self.assertEqual(converted, r"Value\footnote{The **MEX** of $\{0, 2\}$ is $1$.}")

    def test_size_notes_restore_their_math(self):
        converted, notes = tex_to_markdown(r"A \small{Definition $x_{i+1}$}.")
        self.assertIn("$x_{i+1}$", converted)
        self.assertEqual(notes, ["Definition $x_{i+1}$"])

    def test_existing_separator_and_marker_conversion(self):
        converted, _ = tex_to_markdown(r"Tree$^\dagger$ $\rule{20em}{0.4pt}$ next")
        self.assertEqual(converted, "Tree*\n\n---\n\n next")

    def test_escaped_currency_does_not_start_math(self):
        converted, _ = tex_to_markdown(r"\$5 and \textbf{word}; $x = \mathrm{MEX}(S)$")
        self.assertEqual(converted, r"\$5 and **word**; $x = \mathrm{MEX}(S)$")


if __name__ == "__main__":
    unittest.main()
