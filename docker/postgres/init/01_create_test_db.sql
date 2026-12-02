-- Creates a dedicated isolated test database for concurrency experiments
-- so test resets never touch application or user databases.
SELECT 'CREATE DATABASE datarace_test OWNER datarace'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'datarace_test')\gexec
