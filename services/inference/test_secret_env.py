import os
import tempfile
import unittest

from secret_env import load_secret_env


def secret_file(content):
    handle = tempfile.NamedTemporaryFile("w", delete=False, encoding="utf-8", newline="")
    handle.write(content)
    handle.close()
    return handle.name


class LoadSecretEnvTest(unittest.TestCase):
    def test_name_file_fills_name_and_one_trailing_newline_is_removed(self):
        path = secret_file("abc def\n")
        env = {"AMQP_PASSWORD_FILE": path, "OTHER": "kept"}
        self.assertEqual(load_secret_env(env), ["AMQP_PASSWORD"])
        self.assertEqual(env["AMQP_PASSWORD"], "abc def")
        self.assertEqual(env["OTHER"], "kept")
        os.unlink(path)

    def test_nothing_to_do_without_file_variables(self):
        env = {"PORT": "8000", "EMPTY_FILE": ""}
        self.assertEqual(load_secret_env(env), [])
        self.assertEqual(env, {"PORT": "8000", "EMPTY_FILE": ""})

    def test_both_name_and_file_is_an_error_without_the_value(self):
        env = {"A": "inline-value", "A_FILE": "/x"}
        with self.assertRaises(ValueError) as caught:
            load_secret_env(env)
        self.assertIn("A and A_FILE", str(caught.exception))
        self.assertNotIn("inline-value", str(caught.exception))

    def test_unreadable_file_names_variable_and_path(self):
        with self.assertRaises(ValueError) as caught:
            load_secret_env({"A_FILE": "/definitely/not/here"})
        self.assertIn("A_FILE points to /definitely/not/here", str(caught.exception))

    def test_reference_in_url_is_replaced_and_other_variables_are_not_expanded(self):
        path = secret_file("s3cret\n")
        env = {"RABBITMQ_PASSWORD_FILE": path, "AMQP_URL": "amqp://exo:${RABBITMQ_PASSWORD}@rabbitmq:5672", "MAIL_FROM": "Exo ${NOT_EXPANDED}"}
        load_secret_env(env)
        self.assertEqual(env["AMQP_URL"], "amqp://exo:s3cret@rabbitmq:5672")
        self.assertEqual(env["MAIL_FROM"], "Exo ${NOT_EXPANDED}")
        os.unlink(path)

    def test_reference_to_an_unset_variable_is_an_error(self):
        with self.assertRaises(ValueError) as caught:
            load_secret_env({"AMQP_URL": "amqp://exo:${MISSING}@rabbitmq"})
        self.assertIn("refers to ${MISSING}, which is not set", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
