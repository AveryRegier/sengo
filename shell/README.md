# Sengo Shell

This package provides an interactive shell for the Sengo MongoDB-like client:
a serverless, S3-backed document database with no idle compute tier. Use the
shell to develop locally, inspect S3-backed collections, run explain, and
maintain indexes.

Sengo is designed for cost-sensitive applications such as nonprofit and
volunteer systems. It still charges normal S3 storage and request costs, but
does not require a database process to remain running.

## AWS S3 Setup for Sengo

To use the S3 backend, you must have the AWS CLI installed and configured, and an S3 bucket created for your database.

### 1. Install the AWS CLI

Follow the instructions for your OS:  
https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html

### 2. Configure the AWS CLI

Run:

```
aws configure
```

Enter your AWS Access Key ID, Secret Access Key, default region (e.g., `us-east-1`), and output format (`json`).

### 3. Create an S3 Bucket

Choose a unique bucket name (e.g., `sengo-db`):

```
aws s3api create-bucket --bucket sengo-db --region us-east-1
```

### 4. Using the Sengo Shell with S3

Start the shell:

```
npm start
```

Connect to the S3 backend (optionally specify region):

```
sengo> connect sengo-db
```

Use a collection (e.g., `test`):

```
sengo> use test
```

Insert a document:

```
sengo> insertOne {"name": "Bob", "age": 7}
```

You should see output like:

```
{
  "acknowledged": true,
  "insertedId": "..."
}
```

Retrieve documents:

```
sengo> find {}
```

Example output:

```
[
  {
    "name": "Bob",
    "age": 7,
    "_id": "..."
  }
]
```

## Installing the Shell Command

From the repository root, run:

```sh
npm run install-shell-command
```

That builds the workspace and links the shell binary so `sengo` is available on your command line.

## Running the Shell CLI

After the command is installed, launch the interactive shell with:

```sh
npx sengo
```

You can also run it directly as:

```sh
sengo
```

This starts the shell and lets you connect to a memory or S3-backed repository, run commands, and interact with your data.

Run `help` to list shell commands. After selecting a collection with `use`, help also lists its public methods.

Run a collection operation with explain output by prefixing it with `explain`:

```text
sengo> explain find {"status":"active"}
sengo> explain queryPlanner find {"status":"active"}
```

The default verbosity is `executionStats`. `queryPlanner` and
`allPlansExecution` can be supplied immediately after `explain`. Run
`help explain` to list the verbosity options and usage.

Rebuild an existing collection index from its current document data:

```text
sengo> rebuildIndex status_1
```

Refresh stale build-time statistics on every existing secondary index by
rebuilding each one:

```text
sengo> rebuildIndex --all
```

The refresh is an explicit maintenance scan and does not use statistics for
query planning.

---

For more details, see the main README or the client package documentation.
