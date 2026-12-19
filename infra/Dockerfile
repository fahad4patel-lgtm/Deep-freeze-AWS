FROM public.ecr.aws/lambda/python:3.12

COPY infra/requirements-lambda.txt ${LAMBDA_TASK_ROOT}/
RUN pip install --no-cache-dir --default-timeout=120 --retries 5 -r ${LAMBDA_TASK_ROOT}/requirements-lambda.txt

COPY backend/deepfreeze ${LAMBDA_TASK_ROOT}/deepfreeze

CMD ["deepfreeze.lambda_handler.handler"]
